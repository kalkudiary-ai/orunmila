// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-skipped.js — W3 (fix round 3, 2026-12-02): a write into a folder the Sentinel skips by design (.git/,
 * node_modules/, .hg/, .svn/ and the build folders) shows as "skipped by design", never as nothing. The Sentinel keeps one
 * shallow watch on each such folder at the project's top and counts the changes there (never hashing or diffing them);
 * for .git it reads HEAD and names the refs that changed. Its watch rows carry those counts, and the report and the pages
 * say what was skipped, and which agent edits landed there. Real fs.watch on throwaway folders (made-up contents); the
 * counts are what the operating system delivered, so a test waits for at least one, never an exact number.
 */

const { assert, fs, path, tmpDir, rmrf, sleep, it, runAll } = require('./helpers');
const { createSentinels } = require('../src/opon/intake/sentinel');
const { watchProof } = require('../src/opon/watch/proof');

async function until(cond, ms = 6000, poke = () => {}) {
  for (let end = Date.now() + ms, i = 0; Date.now() < end; i++) {
    poke(i);
    await sleep(60);
    if (cond()) return true;
  }
  return cond();
}

function project() {
  const root = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(root, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(root, '.git', 'refs', 'heads', 'main'), 'a'.repeat(40) + '\n');
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(root, 'index.js'), '// made up\n');
  return root;
}

it('W3: the Sentinel counts changes in a skipped folder without a mark for any file there, and reads HEAD and the refs that moved', async () => {
  const root = project();
  const emitted = [];
  const s = createSentinels({ clock: () => ({ mono: '1', wall: 'x' }), key: Buffer.alloc(32, 1), diffOf: () => '', emit: (r, m) => emitted.push(m), debounceMs: 20 });
  try {
    s.watch(root, 1000);
    assert.deepStrictEqual(s.summary(root).git, { head: 'refs/heads/main', refs: [] }, 'HEAD read at the watch\'s start');
    assert.ok(await until(() => (s.summary(root).skipped.node_modules || 0) >= 1, 6000, (i) => fs.writeFileSync(path.join(root, 'node_modules', `p${i}.js`), String(i))), 'a change in node_modules counted');
    assert.ok(
      await until(() => s.summary(root).git.head === 'refs/heads/feat', 6000, (i) => {
        fs.writeFileSync(path.join(root, '.git', 'refs', 'heads', 'feat'), 'b'.repeat(40) + '\n' + i);
        fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feat\n');
      }),
      'HEAD moved: ' + JSON.stringify(s.summary(root)),
    );
    assert.ok(s.summary(root).git.refs.includes('refs/heads/feat'), JSON.stringify(s.summary(root)));
    assert.ok((s.summary(root).skipped['.git'] || 0) >= 1);
    await sleep(100);
    assert.deepStrictEqual(emitted.filter((m) => m.target && /^(node_modules|\.git)\//.test(m.target.path)), [], 'no mark for a file inside a skipped folder');
  } finally {
    s.stop();
    rmrf(root);
  }
});

it('W3: a skipped folder that appears after the watch began (a first build, a first install) is counted from its first change', async () => {
  const root = project();
  const s = createSentinels({ clock: () => ({ mono: '1', wall: 'x' }), key: Buffer.alloc(32, 1), diffOf: () => '', emit: () => {}, debounceMs: 20 });
  try {
    s.watch(root, 1000);
    await sleep(200);
    assert.ok(
      await until(() => (s.summary(root).skipped.dist || 0) >= 1, 6000, (i) => {
        fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(root, 'dist', `out${i}.js`), String(i));
      }),
      JSON.stringify(s.summary(root)),
    );
  } finally {
    s.stop();
    rmrf(root);
  }
});

const S = 1000000000n;
const at = (sec) => String(1000n * S + BigInt(sec) * S);
const ROOT = '/made/up/project';
const header = { session_id: 'ses_w3', project_root: ROOT, config: { exclusions: ['.git/', 'node_modules/', 'dist/'] } };
const row = (sec, says, detail) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says, mono_ns: at(sec), detail: { root: ROOT, ...detail } });
const edit = (sec, p) => ({ source: 'hook', target: { kind: 'file', path: p }, says: 'modified', mono_ns: at(sec), detail: {} });

it("W3: the watch rows' counts are read per session (its last row less its first), with HEAD's move and the refs that changed, and the agent's edits there are named as skipped by design", () => {
  const marks = [
    row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000, skipped: { '.git': 3, node_modules: 40 }, git: { head: 'refs/heads/main', refs: ['refs/heads/old'] } }),
    edit(10, 'dist/app.js'),
    row(60, 'tick', { watchers: 2, skipped: { '.git': 9, node_modules: 40, dist: 2 }, git: { head: 'refs/heads/feat', refs: ['refs/heads/feat', 'refs/heads/old'] } }),
    row(70, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 2, skipped: { '.git': 9, node_modules: 40, dist: 2 }, git: { head: 'refs/heads/feat', refs: ['refs/heads/feat', 'refs/heads/old'] } }),
  ];
  const p = watchProof({ header, marks });
  assert.deepStrictEqual(p.skipped, { '.git': 6, dist: 2 }, 'node_modules did not change in this session');
  assert.deepStrictEqual(p.git, { from: 'refs/heads/main', to: 'refs/heads/feat', refs: ['refs/heads/feat'] });
  assert.deepStrictEqual(p.skipped_edits, ['dist/app.js']);
  assert.strictEqual(
    p.skipped_sentence,
    'Skipped by design (the Sentinel does not look inside these folders; it counts the changes there): .git/ 6 changes (HEAD refs/heads/main, then refs/heads/feat; refs changed: refs/heads/feat), dist/ 2 changes. The agent edited 1 file in them, which the Glove recorded: dist/app.js.',
  );
  const none = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 })] });
  assert.strictEqual(none.skipped_sentence, null, 'nothing skipped changed: no sentence');
});

it('W3: the report and the trail page say "skipped by design" where the Sentinel skips a folder, never that it saw nothing', () => {
  const { buildReport, renderText, witnessWords } = require('../src/babalawo/report');
  assert.strictEqual(
    witnessWords({ glove: { status: 'saw', says: ['modified'], mark_seqs: [] }, sentinel: { status: 'out_of_scope', scope: 'excluded' } }, new Map()),
    'The Glove recorded modified; the Sentinel skips this folder by design (it does not look inside it).',
  );
  const marks = [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000, skipped: { dist: 1 } }), edit(10, 'dist/app.js'), row(60, 'tick', { watchers: 2, skipped: { dist: 4 } })];
  const text = renderText(buildReport({ header, marks, odus: [], verdicts: [] }));
  assert.ok(text.includes('Skipped by design (the Sentinel does not look inside these folders; it counts the changes there): dist/ 3 changes. The agent edited 1 file in them, which the Glove recorded: dist/app.js.'), text);
  const { renderSessionHtml } = require('../src/render/html');
  const html = renderSessionHtml('ses_w3', [], null, { witnesses: null, judge: null, watch: watchProof({ header, marks }) });
  assert.ok(html.includes('Skipped by design'), 'the page says it too');
});

runAll('watch-skipped');
