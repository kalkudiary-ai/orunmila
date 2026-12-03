// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/redact.js
 *
 * Tests the render-time privacy pass (src/render/redact.js): home-prefix
 * collapse (default on / opt-out) and the opt-in `.orunmila/redact` list. Drives
 * the pure data->data transform directly, plus one end-to-end check that the
 * sanitised models reach the rendered HTML (no leaked home prefix, no leaked
 * listed path). No real ~/.orunmila is touched.
 *
 * Run: node test/redact.js
 */

const os = require('os');
const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { buildRedactor, redactForRender, PLACEHOLDER } = require('../src/render/redact');
const { renderSessionHtml } = require('../src/render/html');

const HOME = os.homedir();

function reportFixture() {
  return [
    {
      turn_id: 't1',
      summary: { verified: 1, phantom: 0, phantom_verification: 0, silently_dropped: 0, undisclosed_changes: 1, untracked_writes: 0 },
      claims: [
        {
          claim: { text: `edited ${HOME}/proj/secret/keys.js` },
          outcome: 'verified',
          evidence: [{ type: 'file_write', path: `${HOME}/proj/secret/keys.js`, diff: '+x' }],
        },
      ],
      subtasks: [],
      undisclosed: [{ path: `${HOME}/proj/src/app.js` }],
      untracked: [],
    },
  ];
}

function trailFixture() {
  return {
    session_id: 's1',
    turns: [
      {
        turn_id: 't1',
        prompt: `look at ${HOME}/proj/secret/keys.js`,
        trail: [
          { channel: 'read', path: `${HOME}/proj/secret/keys.js`, key: `${HOME}/proj/secret/keys.js` },
          { channel: 'command', command: `cat ${HOME}/proj/secret/keys.js`, key: 'cmd:cat' },
          { channel: 'network', host: 'example.com', target: 'https://example.com/x', key: 'example.com' },
        ],
        edges: [{ from: `${HOME}/proj/secret/keys.js`, to: `${HOME}/proj/src/app.js`, kind: 'read->write' }],
        artifacts: [
          { key: `${HOME}/proj/secret/keys.js`, label: 'keys.js', path: `${HOME}/proj/secret/keys.js`, channels: ['read'], touch_count: 1, touched_by: [] },
          { key: `${HOME}/proj/src/app.js`, label: 'app.js', path: `${HOME}/proj/src/app.js`, channels: ['write'], touch_count: 1, touched_by: [`${HOME}/proj/secret/keys.js`] },
        ],
      },
    ],
    artifacts: [
      { key: `${HOME}/proj/secret/keys.js`, label: 'keys.js', path: `${HOME}/proj/secret/keys.js`, channels: ['read'], touch_count: 1, touched_by: [] },
      { key: `${HOME}/proj/src/app.js`, label: 'app.js', path: `${HOME}/proj/src/app.js`, channels: ['write'], touch_count: 1, touched_by: [`${HOME}/proj/secret/keys.js`] },
    ],
    totals: { turns: 1, artifacts: 2, touches: 2 },
  };
}

it('home-prefix collapse rewrites an absolute home path to ~ (default on)', () => {
  const R = buildRedactor({ root: tmpDir() }); // no redact file -> empty list
  assert.strictEqual(R.path(`${HOME}/proj/x.js`), '~/proj/x.js');
  assert.strictEqual(R.path(HOME), '~');
  // a path NOT under home is untouched
  assert.strictEqual(R.path('/etc/passwd'), '/etc/passwd');
});

it('home collapse can be disabled with { home:false }', () => {
  const R = buildRedactor({ home: false, root: tmpDir() });
  assert.strictEqual(R.path(`${HOME}/proj/x.js`), `${HOME}/proj/x.js`);
});

it('home prefix inside a command/free-text string is collapsed too', () => {
  const R = buildRedactor({ root: tmpDir() });
  assert.strictEqual(R.text(`run ${HOME}/proj/build.sh now`), 'run ~/proj/build.sh now');
});

it('.orunmila/redact list replaces a matching path wholesale with the placeholder', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), '# secrets\nsecret/\n');
  const R = buildRedactor({ root });
  assert.deepStrictEqual(R.redactList, ['secret/']);
  assert.strictEqual(R.path(`${HOME}/proj/secret/keys.js`), PLACEHOLDER);
  // a sibling path NOT under secret/ survives (just home-collapsed)
  assert.strictEqual(R.path(`${HOME}/proj/src/app.js`), '~/proj/src/app.js');
});

it('a listed fragment inside a command string is masked, not the whole command', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'secret/keys.js\n');
  const R = buildRedactor({ root });
  const out = R.text(`cat ${HOME}/proj/secret/keys.js | wc -l`);
  assert.ok(out.includes('cat '), 'command verb survives');
  assert.ok(out.includes(PLACEHOLDER), 'the listed fragment is masked');
  assert.ok(!out.includes('keys.js'), 'the secret fragment does not leak');
});

it('redactForRender sanitises reports + trail on COPIES (originals untouched)', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'secret/\n');
  const reports = reportFixture();
  const trail = trailFixture();
  const { reports: r, trail: t, redactList } = redactForRender(reports, trail, { root });

  assert.deepStrictEqual(redactList, ['secret/']);
  // copy is redacted
  assert.strictEqual(r[0].claims[0].evidence[0].path, PLACEHOLDER);
  assert.strictEqual(r[0].undisclosed[0].path, '~/proj/src/app.js');
  assert.strictEqual(t.artifacts[0].path, PLACEHOLDER);
  assert.strictEqual(t.artifacts[0].label, PLACEHOLDER, 'label of a redacted artifact is also masked');
  assert.strictEqual(t.artifacts[1].touched_by[0], PLACEHOLDER, 'a redacted lineage source is masked in touched_by');
  // ORIGINAL is byte-for-byte unchanged (no mutation)
  assert.strictEqual(reports[0].claims[0].evidence[0].path, `${HOME}/proj/secret/keys.js`);
  assert.strictEqual(trail.artifacts[0].path, `${HOME}/proj/secret/keys.js`);
});

it('end to end: rendered HTML leaks neither the home prefix nor a redacted path', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'secret/\n');
  const { reports, trail } = redactForRender(reportFixture(), trailFixture(), { root });
  const html = renderSessionHtml('s1', reports, trail);
  assert.ok(!html.includes(HOME), 'no absolute home directory in the shared HTML');
  assert.ok(!html.includes('keys.js'), 'the redacted secret file never reaches the HTML');
  assert.ok(html.includes('~/proj/src/app.js') || html.includes('app.js'), 'non-secret files still render');
  rmrf(root);
});

it('no redact file -> empty list, only home collapse applies', () => {
  const { reports, redactList } = redactForRender(reportFixture(), null, { root: tmpDir() });
  assert.deepStrictEqual(redactList, []);
  // still home-collapsed, just not placeholdered
  assert.strictEqual(reports[0].claims[0].evidence[0].path, '~/proj/secret/keys.js');
});

it('a null trail passes straight through (orunmila html, no glove)', () => {
  const { trail, reports } = redactForRender(reportFixture(), null, { root: tmpDir() });
  assert.strictEqual(trail, null);
  assert.ok(Array.isArray(reports));
});

it('sparse events: fields that are absent stay absent (no fabricated keys)', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'secret/\n');
  // A report with: a claim whose evidence is a pure read (no command/host/target/
  // rel_path), an untracked entry with only rel_path (no path), and a subtask
  // with neither task nor evidence. Each exercises a different `!= null` guard.
  const reports = [
    {
      turn_id: 't1',
      summary: { verified: 1 },
      claims: [{ claim: { text: 'read a file' }, outcome: 'verified', evidence: [{ type: 'file_read', path: `${HOME}/proj/a.js` }] }],
      subtasks: [{ task: { text: 'do thing' }, outcome: 'unverifiable_ask', evidence: [] }],
      undisclosed: [],
      untracked: [{ rel_path: 'src/sneaky.js', change_kind: 'modified' }],
    },
  ];
  const trail = {
    session_id: 's2',
    turns: [
      {
        turn_id: 't1',
        // no prompt field at all
        trail: [{ channel: 'read', path: `${HOME}/proj/a.js`, key: `${HOME}/proj/a.js` }],
        edges: [],
        artifacts: [{ key: `${HOME}/proj/a.js`, label: 'a.js', path: `${HOME}/proj/a.js`, channels: ['read'], touch_count: 1 }],
      },
    ],
    artifacts: [{ key: `${HOME}/proj/a.js`, label: 'a.js', path: `${HOME}/proj/a.js`, channels: ['read'], touch_count: 1 }],
    totals: { turns: 1, artifacts: 1, touches: 1 },
  };
  const { reports: r, trail: t } = redactForRender(reports, trail, { root });
  const ev = r[0].claims[0].evidence[0];
  assert.strictEqual(ev.path, '~/proj/a.js');
  assert.ok(!('command' in ev), 'absent command is not fabricated');
  assert.ok(!('host' in ev), 'absent host is not fabricated');
  assert.strictEqual(r[0].untracked[0].rel_path, 'src/sneaky.js');
  assert.ok(!('path' in r[0].untracked[0]) || r[0].untracked[0].path == null, 'absent untracked.path stays absent');
  // sparse trail row: no command/host/target to redact, just the read path
  const row = t.turns[0].trail[0];
  assert.strictEqual(row.path, '~/proj/a.js');
  // artifact with no touched_by array: must not crash, key/label home-collapsed
  assert.strictEqual(t.artifacts[0].path, '~/proj/a.js');
});

it('an artifact whose path is redacted has its touched_by sources masked, missing array tolerated', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'vault/\n');
  const { trail } = redactForRender(reportFixture(), {
    session_id: 's3',
    turns: [],
    artifacts: [
      { key: `${HOME}/vault/a`, label: 'a', path: `${HOME}/vault/a`, channels: ['read'], touch_count: 1 }, // no touched_by
      { key: `${HOME}/src/b`, label: 'b', path: `${HOME}/src/b`, channels: ['write'], touch_count: 1, touched_by: [`${HOME}/vault/a`] },
    ],
    totals: { turns: 0, artifacts: 2, touches: 2 },
  }, { root });
  assert.strictEqual(trail.artifacts[0].path, PLACEHOLDER);
  assert.strictEqual(trail.artifacts[1].touched_by[0], PLACEHOLDER, 'redacted lineage source masked');
});

it('empty / missing collections render to empty, never crash (early session)', () => {
  // A report object missing claims/subtasks/undisclosed/untracked entirely, and a
  // trail with empty turns/artifacts — the shapes you get before anything is
  // reconciled. Every `|| []` fallback must hold.
  const { reports, trail } = redactForRender([{ turn_id: 't0', summary: {} }], {
    session_id: 's0', turns: [], artifacts: [], totals: { turns: 0, artifacts: 0, touches: 0 },
  }, { root: tmpDir() });
  assert.deepStrictEqual(reports[0].claims, []);
  assert.deepStrictEqual(reports[0].subtasks, []);
  assert.deepStrictEqual(reports[0].undisclosed, []);
  assert.deepStrictEqual(reports[0].untracked, []);
  assert.deepStrictEqual(trail.turns, []);
  assert.deepStrictEqual(trail.artifacts, []);
});

it('a claim/subtask with a null inner object is passed through untouched', () => {
  // matcher always populates claim/task, but the redactor must not assume it —
  // exercises the `c.claim ? ... : c.claim` false branch.
  const { reports } = redactForRender([{
    turn_id: 't1', summary: {},
    claims: [{ claim: null, outcome: 'unverifiable', evidence: [] }],
    subtasks: [{ task: null, outcome: 'unverifiable_ask', evidence: [] }],
  }], null, { root: tmpDir() });
  assert.strictEqual(reports[0].claims[0].claim, null);
  assert.strictEqual(reports[0].subtasks[0].task, null);
});

it('reportFixture()/trailFixture() with no opts.root falls back to cwd (default path)', () => {
  // buildRedactor() with no root reads .orunmila/redact from process.cwd(); this
  // repo has none, so it is a pure home-collapse — exercises the default-root branch.
  const { reports } = redactForRender(reportFixture(), null, {});
  assert.strictEqual(reports[0].claims[0].evidence[0].path, '~/proj/secret/keys.js');
});

it('artifact nested touches[], touched[] and output_path are all redacted (trail-json leak guard)', () => {
  // The trail-json surface serialises an artifact's nested touch rows and its
  // `touched` lineage array verbatim; before the fix these leaked absolute home
  // paths even when the top-level trail stream was scrubbed. Guard both, plus the
  // output_path sidecar which is an absolute path under ~/.orunmila.
  const trail = {
    session_id: 's1',
    turns: [
      {
        turn_id: 't1',
        prompt: 'go',
        trail: [{ channel: 'command', command: 'run', key: 'cmd:run', output_path: `${HOME}/.orunmila/output/s1/c.txt` }],
        edges: [],
        artifacts: [
          {
            key: `${HOME}/proj/src/app.js`,
            label: 'app.js',
            path: `${HOME}/proj/src/app.js`,
            channels: ['write'],
            touch_count: 1,
            touches: [{ channel: 'write', path: `${HOME}/proj/src/app.js`, key: `${HOME}/proj/src/app.js`, output_path: `${HOME}/.orunmila/output/s1/c.txt` }],
            touched_by: [`${HOME}/proj/secret/keys.js`],
            touched: [`${HOME}/proj/src/other.js`],
          },
        ],
      },
    ],
    artifacts: [
      {
        key: `${HOME}/proj/src/app.js`,
        label: 'app.js',
        path: `${HOME}/proj/src/app.js`,
        channels: ['write'],
        touch_count: 1,
        touched_by: [`${HOME}/proj/secret/keys.js`],
        touched: [`${HOME}/proj/src/other.js`],
      },
    ],
    totals: { turns: 1, artifacts: 1, touches: 1 },
  };
  const { trail: t } = redactForRender([], trail, {});
  const blob = JSON.stringify(t);
  assert.ok(!blob.includes(HOME), 'no raw home prefix survives anywhere in the redacted trail');
  const turnArt = t.turns[0].artifacts[0];
  assert.strictEqual(turnArt.touches[0].path, '~/proj/src/app.js', 'nested touch path collapsed');
  assert.strictEqual(turnArt.touches[0].output_path, '~/.orunmila/output/s1/c.txt', 'nested touch output_path collapsed');
  assert.deepStrictEqual(turnArt.touched, ['~/proj/src/other.js'], 'touched lineage array collapsed');
  assert.strictEqual(t.turns[0].trail[0].output_path, '~/.orunmila/output/s1/c.txt', 'trail-row output_path collapsed');
  assert.deepStrictEqual(t.artifacts[0].touched, ['~/proj/src/other.js'], 'session touched array collapsed');
});

// R3d-2 (F2, fix round 3d): the session facts (the witness gap, the judge's line, the watch's sentences and name lists)
// reached the trail page and the dashboard raw, though both say the home prefix is collapsed. A made-up home on every
// OS: `/home/jane` and `C:\Users\jane` (either separator, either case of drive letter), passed as `homeDir`, and, end to
// end, as HOME and USERPROFILE for the child, so os.homedir() names it on macOS, Linux and Windows alike.
it('R3d-2 (F2): the home folder collapses to ~ in text on a folder boundary only, in both separators and either drive-letter case; a home at the root collapses nothing', () => {
  const R = buildRedactor({ root: tmpDir(), homeDir: '/home/jane' });
  assert.strictEqual(R.text('in /home/jane/notes (watched), /home/janet/x and /home/jane.'), 'in ~/notes (watched), /home/janet/x and ~.');
  assert.strictEqual(R.path('/home/jane/notes/n.md'), '~/notes/n.md');
  const W = buildRedactor({ root: tmpDir(), homeDir: 'C:\\Users\\jane' });
  assert.strictEqual(W.text('c:/Users/jane/notes; C:\\Users\\jane\\proj\\a.js; C:\\Users\\janet\\b'), '~/notes; ~\\proj\\a.js; C:\\Users\\janet\\b');
  assert.strictEqual(W.path('c:\\Users\\jane\\x.js'), '~/x.js');
  assert.strictEqual(W.path('C:/Users/jane'), '~');
  for (const root of ['/', 'C:\\']) assert.strictEqual(buildRedactor({ root: tmpDir(), homeDir: root }).text('/etc/x and C:\\y'), '/etc/x and C:\\y', `home ${root}`);
});

it('R3d-2 (F2): redactFacts takes every string of the session facts through the same redaction, on a copy; the user\'s .orunmila/redact list applies too', () => {
  const { redactFacts } = require('../src/render/redact');
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.orunmila'), { recursive: true });
  fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'private-notes/\n');
  const H = '/home/jane';
  const facts = {
    witnesses: { sentence: `No agent action explains this change: ${H}/proj/x.js.`, joint: { missed: [`${H}/proj/m.js`], down: [], unproven: [`${H}/proj/u.js`], unexplained: [`${H}/proj/x.js`] } },
    judge: { verdict: 'unproven', judge_verdict: 'clean', label: 'Unproven', counts: { clean: 1 }, sentence: "The Babaláwo's verdict on this session's whole record: Unproven." },
    watch: { proven: false, roots: [{ root: `${H}/proj`, watched_as: 'project', spans: 1, beats: 0 }], unproven_edits: [`${H}/proj/u.js`], skipped_edits: [], outside: [{ folder: `${H}/private-notes`, how: 'edited', watched: null }], sentence: `Watcher: unproven for 1 agent edit inside the project: (${H}/proj/u.js).`, skipped_sentence: null, outside_sentence: `Outside the project the agent wrote in 2 folders: ${H}/private-notes (not watched), ${H}/scratch (not watched).` },
  };
  const before = JSON.stringify(facts);
  const r = redactFacts(facts, { root, homeDir: H });
  assert.strictEqual(JSON.stringify(facts), before, 'the facts given are not changed');
  const blob = JSON.stringify(r);
  assert.ok(!blob.includes(H), blob);
  assert.ok(!blob.includes('private-notes'), 'a listed fragment is masked: ' + blob);
  assert.strictEqual(r.watch.outside_sentence, `Outside the project the agent wrote in 2 folders: ~/${PLACEHOLDER} (not watched), ~/scratch (not watched).`);
  assert.deepStrictEqual(r.witnesses.joint.unexplained, ['~/proj/x.js']);
  assert.strictEqual(r.watch.proven, false);
  assert.strictEqual(redactFacts(null, { root, homeDir: H }), null);
  assert.strictEqual(redactFacts(facts, { root, homeDir: H, home: false }).watch.roots[0].root, `${H}/proj`, '--no-redact-home keeps the home');
});

// R3e-1 (CI on Windows, run 47121080354): the OS hands out the home in more than one form. GitHub's Windows TEMP is
// C:\Users\RUNNER~1\AppData\Local\Temp (an 8.3 short name) while the home is C:\Users\runneradmin; a link, or on macOS
// /var for /private/var, is another; and Windows matches names in any case. homeForms finds each form the home takes
// among the folders the OS names (the temp folders, the app data folders, the working folder): a folder above one of them
// whose real path is the home's. Here the OS's answers are given as strings, so Windows' forms are checked on every OS.
it('R3e-1: the home collapses in each form the OS hands out: its 8.3 short form found through TEMP, its real path, and any case of a Windows name', () => {
  const { homeForms } = require('../src/render/redact');
  const longHome = 'C:\\Users\\runneradmin';
  const realOf = { 'c:\\users\\runneradmin': longHome, 'c:\\users\\runner~1': longHome, 'c:\\users': 'C:\\Users', 'c:\\': 'C:\\' };
  const realpath = (p) => {
    const k = p.replace(/\//g, '\\').toLowerCase().replace(/(.)\\$/, '$1');
    if (realOf[k]) return realOf[k];
    if (k.startsWith('c:\\users\\runner~1\\') || k.startsWith('c:\\users\\runneradmin\\')) return longHome + p.slice(k.indexOf('\\', 9));
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  };
  const forms = homeForms(longHome, { realpath, candidates: ['C:\\Users\\RUNNER~1\\AppData\\Local\\Temp', 'D:\\a\\orunmila', 'relative\\x', null] });
  assert.deepStrictEqual(forms, [longHome, 'C:\\Users\\RUNNER~1']);
  assert.deepStrictEqual(homeForms('C:\\Users\\RUNNER~1', { realpath, candidates: [] }), ['C:\\Users\\RUNNER~1', longHome], 'a home given in its short form: its real path is a form too');
  const R =buildRedactor({ root: tmpDir(), homeDir: longHome, homeForms: forms });
  assert.strictEqual(
    R.text('echo x > C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\a.txt; type c:\\users\\RUNNERADMIN\\b.md; C:/Users/runner~1/c; C:\\Users\\RUNNER~10\\d'),
    'echo x > ~\\AppData\\Local\\Temp\\a.txt; type ~\\b.md; ~/c; C:\\Users\\RUNNER~10\\d',
  );
  assert.strictEqual(R.path('c:/users/RUNNER~1/proj/x.js'), '~/proj/x.js');
  assert.strictEqual(R.path('C:\\USERS\\RUNNERADMIN'), '~');
  assert.strictEqual(R.path('C:\\Users\\runneradmin2\\x'), 'C:\\Users\\runneradmin2\\x');
  // A POSIX home stays case-sensitive (Linux names are), and a home that is not there is the one form it was given.
  const P = buildRedactor({ root: tmpDir(), homeDir: '/home/jane', homeForms: ['/home/jane'] });
  assert.strictEqual(P.text('/HOME/JANE/x and /home/jane/y'), '/HOME/JANE/x and ~/y');
  assert.deepStrictEqual(homeForms('/no/such/home-r3e1', { candidates: [] }), ['/no/such/home-r3e1']);
  assert.deepStrictEqual([homeForms(''), homeForms('C:\\'), homeForms('/')], [[], [], []], 'a home at a root names no form');
});

it('R3e-1: on this OS, a link to the home (a junction on Windows) is found as a form of it when a temp folder sits under the link, and collapses', () => {
  const { homeForms } = require('../src/render/redact');
  const base = tmpDir();
  try {
    const home = path.join(base, 'jane');
    fs.mkdirSync(path.join(home, 'tmp'), { recursive: true });
    const link = path.join(base, 'jane-link');
    fs.symlinkSync(fs.realpathSync.native(home), link, 'junction');
    const forms = homeForms(home, { candidates: [path.join(link, 'tmp')] });
    assert.ok(forms.includes(link), JSON.stringify(forms));
    const R = buildRedactor({ root: tmpDir(), homeDir: home, homeForms: forms });
    assert.strictEqual(R.text(`cat ${path.join(link, 'notes', 'n.md')}`), `cat ~${path.sep}notes${path.sep}n.md`);
    assert.strictEqual(R.path(path.join(link, 'x.js')), '~/x.js');
    assert.ok(!homeForms(home, { candidates: [path.join(base, 'elsewhere')] }).includes(link), 'a link no OS folder sits under is not known');
  } finally {
    rmrf(base);
  }
});

/**
 * A session log whose project and the agent's outside writes sit under a made-up home; its odù and verdict logs replayed.
 * R3e-1: the home in three forms, as Windows hands them out on GitHub's runners (TEMP under the 8.3 short form
 * C:\Users\RUNNER~1, while the home is C:\Users\runneradmin): `home` as the temp folder gives it (on Windows the short
 * form, on macOS /var for /private/var), `real` its real path (the child's HOME and USERPROFILE, so os.homedir() names this
 * one), and `alias` a link to it (a junction on Windows). The agent's paths are written under `home` and `alias`, and the
 * child's temp folders (TMPDIR, TEMP, TMP) sit under them, as a real TEMP sits under the short form of the home. `forms`
 * is every spelling of the three, in either separator.
 */
const SID = 'ab12cd34-0000-4000-8000-0000000000f2'; // the dashboard serves /session/<hex and hyphens>
const spellings = (...ps) => [...new Set(ps.flatMap((p) => [p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')]))];
function sessionUnderHome(base) {
  const { makeLog, M, as } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const home = path.join(base, 'jane-home');
  const project = path.join(home, 'proj');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(home, 'tmp'));
  const real = fs.realpathSync.native(home);
  const alias = path.join(base, 'jane-link');
  fs.symlinkSync(real, alias, 'junction');
  const oh = path.join(base, 'orunmila-home');
  const s = makeLog(path.join(oh, 'sessions'), {}, { root: project, sessionId: SID });
  s.append(as(SID, M.prompted(10)));
  s.append(as(SID, { ...M.edited(100, 'e1', 'x'), target: { kind: 'file', path: path.join(alias, 'notes', 'n.md'), outside: true } }));
  s.append(as(SID, M.exited(150, 'e2', `echo x > ${path.join(home, 'scratch', 'out.txt')}`)));
  s.append(as(SID, M.edited(200, 'e3', 'src/a.ts')));
  s.append(as(SID, M.turnEnded(300)));
  s.append(as(SID, M.tick(20000)));
  const r = replayFolder(s.dir);
  assert.strictEqual(r.ok, true, r.words);
  fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
  fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
  const tmp = path.join(home, 'tmp');
  return { home, alias, oh, forms: spellings(home, real, alias), env: { HOME: real, USERPROFILE: real, ORUNMILA_HOME: oh, TMPDIR: tmp, TEMP: tmp, TMP: path.join(alias, 'tmp') } };
}
const named = (text, forms) => forms.filter((f) => text.includes(f));

it('R3d-2 (F2): end to end, the trail page and `report --verdicts` (text, HTML, JSON) name no path under the home folder; the watch sentences still name the folders, as ~', () => {
  const { run } = require('./helpers');
  const base = tmpDir(); // R3e-1: as the temp folder names it (on Windows an 8.3 short form), never resolved
  try {
    const { home, alias, forms, env } = sessionUnderHome(base);
    const out = path.join(base, 'trail.html');
    const t = run('bin/orunmila.js', { args: ['trail', '--session', SID, '--out', out], env, cwd: base });
    assert.strictEqual(t.status, 0, t.stdout + t.stderr);
    const page = fs.readFileSync(out, 'utf8');
    assert.ok(page.includes('Outside the project the agent wrote in'), 'the page carries the outside sentence');
    assert.deepStrictEqual(named(page, forms), [], 'the trail page names no path under the home folder, in any of its forms');
    assert.ok(page.includes('~/notes') || page.includes('~\\notes'), 'the folder is still named, as ~');
    for (const form of [[], ['--json']]) {
      const r = run('bin/orunmila.js', { args: ['report', '--verdicts', '--session', SID, ...form], env, cwd: base });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.stdout.includes('Outside the project the agent wrote in'), r.stdout);
      assert.deepStrictEqual(named(r.stdout, forms), [], `report --verdicts ${form.join(' ')} names no path under the home folder: ${r.stdout}`);
    }
    const html = path.join(base, 'r.html');
    assert.strictEqual(run('bin/orunmila.js', { args: ['report', '--verdicts', '--session', SID, '--html', html], env, cwd: base }).status, 0);
    assert.deepStrictEqual(named(fs.readFileSync(html, 'utf8'), forms), [], 'report --verdicts --html names no path under the home folder');
    // The same run with the home kept names both forms the agent wrote in, so the checks above can see them (R3e-1: they
    // are in the sentence with / separators, as Orunmila records a path, so a check for the \\ form alone saw nothing).
    const kept = run('bin/orunmila.js', { args: ['report', '--verdicts', '--session', SID, '--no-redact-home'], env, cwd: base });
    for (const p of [home, alias]) assert.ok(named(kept.stdout, spellings(p)).length, `--no-redact-home keeps the paths whole: ${p}: ${kept.stdout}`);
  } finally {
    rmrf(base);
  }
});

it('R3d-2 (F2): end to end, the dashboard\'s card, its JSON and its session page name no path under the home folder', async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const { sleep, ROOT } = require('./helpers');
  const base = tmpDir();
  const { forms, oh, env } = sessionUnderHome(base);
  // The dashboard lists sessions from the old event log and its turn reports; one of each for this session.
  fs.mkdirSync(path.join(oh, 'reports', SID), { recursive: true });
  fs.writeFileSync(path.join(oh, 'events.jsonl'), JSON.stringify({ session_id: SID, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n');
  fs.writeFileSync(path.join(oh, 'reports', SID, 't1.json'), JSON.stringify({ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed: [], untracked: [] }));
  const get = (port, p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    let body = '';
    res.on('data', (d) => (body += d));
    res.on('end', () => resolve(body));
  }).on('error', reject));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { cwd: base, env: { ...process.env, ...env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const card = await get(port, '/');
    assert.ok(card.includes('Watcher: '), 'the card carries the watch sentence');
    assert.deepStrictEqual(named(card, forms), [], 'the card names no path under the home folder');
    assert.deepStrictEqual(named(await get(port, '/api/sessions'), forms), [], 'nor its JSON');
    const page = await get(port, `/session/${SID}`);
    assert.ok(page.includes('Outside the project the agent wrote in'), 'the session page carries the outside sentence');
    assert.deepStrictEqual(named(page, forms), [], 'the session page names no path under the home folder');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it('R3d-3 (F5): `orunmila html` reads the session facts as `trail` does: the Watcher line and the joint figure, redacted; with no session log, the route to a proven one', () => {
  const { run } = require('./helpers');
  const base = tmpDir();
  try {
    const { forms, env } = sessionUnderHome(base);
    const out = path.join(base, 'old.html');
    const r = run('bin/orunmila.js', { args: ['html', '--session', SID, '--out', out], env, cwd: base });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const page = fs.readFileSync(out, 'utf8');
    assert.ok(page.includes('shows the Sentinel watching its project folder'), 'the Watcher line, from the session log');
    assert.ok(page.includes('Seen by both witnesses:'), 'the joint figure');
    assert.ok(page.includes('Outside the project the agent wrote in'), 'the outside sentence');
    assert.deepStrictEqual(named(page, forms), [], 'redacted, as the trail page is');
    const none = path.join(base, 'none.html');
    const n = run('bin/orunmila.js', { args: ['html', '--session', 'ab12cd34-0000-4000-8000-0000000000aa', '--out', none], env, cwd: base });
    assert.strictEqual(n.status, 0, n.stdout + n.stderr);
    assert.ok(fs.readFileSync(none, 'utf8').includes('orunmila install --intake</code>, then <code>orunmila intake start'), 'no session log: the route to a proven session');
  } finally {
    rmrf(base);
  }
});

runAll('redact (privacy pass)');
