// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-standalone.js — the standalone watcher proves it was on (O, 2026-12-03: "first order of business, fix it";
 * LD429; research/fix-watch-2026-12-03/decisions.md W-D1 to W-D9). On the README's Quickstart route (the hooks, then
 * `orunmila watch`) a session had no way to read Clean: the standalone Sentinel wrote no watch rows, and the pages read
 * the watch only from the intake's log. Now `orunmila watch` and `watch-fs` write W1's started / heartbeat / exited rows
 * into the event log, the hooks record the session's working folder, and the one proof (src/opon/watch/proof.js) reads
 * them for a session with no intake log: Clean when the rows prove the watch, Unproven when they do not.
 *
 * Made-up paths and sessions only, in throwaway folders and an isolated ORUNMILA_HOME. Every OS: a folder reached through
 * a link (a junction on Windows, which needs no administrator) must come out as one real path at both ends; the
 * end-to-end run stops the watcher with SIGINT, which Windows cannot hand to a handler, so it asserts nothing that needs
 * the exited row there.
 */

const { spawn } = require('child_process');
const { assert, fs, path, tmpDir, rmrf, run, it, runAll, sleep, ROOT, WINDOWS } = require('./helpers');

const real = (p) => fs.realpathSync.native(p);
const readLog = (home) => {
  const f = path.join(home, 'events.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
};
const rowsOf = (home) => readLog(home).filter((e) => e.type === 'sentinel_watch');

/** A folder `real/` and a link to it, `link/`: the hooks and the watcher are both handed the link. */
function linkedProject(base) {
  const target = path.join(base, 'project');
  fs.mkdirSync(target, { recursive: true });
  const link = path.join(base, 'link');
  fs.symlinkSync(target, link, 'junction'); // the type is read on Windows only
  return { target: real(target), link };
}

async function until(cond, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (cond()) return true;
  return cond();
}

// --- the writer --------------------------------------------------------------

it('W-D1/W-D2: startSentinel with rows writes started (the real path, what it holds, its heartbeat, its exclusions), a heartbeat each beat, and exited at stop; with no rows option, none', async () => {
  const base = tmpDir();
  const home = path.join(base, 'home');
  const prev = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = home;
  delete require.cache[require.resolve('../src/store/eventlog')];
  delete require.cache[require.resolve('../src/capture/fs-sentinel')];
  try {
    const { startSentinel } = require('../src/capture/fs-sentinel');
    const { target, link } = linkedProject(base);
    const s = startSentinel({ root: link, log: () => {}, rows: { beatMs: 100 } });
    const ticked = await until(() => rowsOf(home).filter((r) => r.says === 'tick').length >= 2, 5000);
    s.stop('the test stopped it');
    const rows = rowsOf(home);
    assert.ok(ticked, 'two heartbeats within 5 s at a 100 ms beat');
    assert.strictEqual(rows[0].says, 'started');
    assert.strictEqual(rows[0].root, target, 'the real path, the link resolved');
    assert.strictEqual(rows[0].watched_as, 'project');
    assert.strictEqual(rows[0].beat_ms, 100);
    assert.ok(Number.isInteger(rows[0].watchers) && rows[0].watchers >= 1, 'it holds the folder open');
    assert.ok(Array.isArray(rows[0].exclusions) && rows[0].exclusions.includes('node_modules/'), 'what it skips by design');
    assert.strictEqual(rows[0].session_id, null, 'it knows no session');
    assert.strictEqual(rows[0].source, 'fs-sentinel');
    assert.strictEqual(rows[rows.length - 1].says, 'exited');
    assert.strictEqual(rows[rows.length - 1].reason, 'the test stopped it');
    assert.ok(rows.every((r) => r.root === target && r.pid === process.pid));
    const n = rows.length;
    await sleep(350);
    assert.strictEqual(rowsOf(home).length, n, 'no heartbeat after the stop');
    const quiet = startSentinel({ root: link, log: () => {} });
    quiet.stop();
    assert.strictEqual(rowsOf(home).length, n, 'a caller that does not ask for rows gets none');
  } finally {
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    delete require.cache[require.resolve('../src/store/eventlog')];
    rmrf(base);
  }
});

// --- the hooks ---------------------------------------------------------------

it("W-D3: the hooks record the payload's working folder as its real path on a prompt and a file write; a payload with none records none", () => {
  const base = tmpDir();
  const home = path.join(base, 'home');
  try {
    const { target, link } = linkedProject(base);
    const env = { ORUNMILA_HOME: home };
    const sid = 'ses_ws_cwd';
    run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, hook_event_name: 'UserPromptSubmit', prompt: 'make a.js', cwd: link }), env });
    fs.writeFileSync(path.join(target, 'a.js'), 'x\n');
    run('src/capture/claude-code/post-tool-use.js', { input: JSON.stringify({ session_id: sid, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(link, 'a.js'), content: 'x\n' }, tool_response: {}, tool_use_id: 'c1', cwd: link }), env });
    run('src/capture/claude-code/post-tool-use.js', { input: JSON.stringify({ session_id: 'ses_ws_nocwd', hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(target, 'a.js') }, tool_response: {}, tool_use_id: 'c2' }), env });
    const ev = readLog(home);
    const prompt = ev.find((e) => e.session_id === sid && e.type === 'user_prompt');
    const write = ev.find((e) => e.session_id === sid && e.type === 'file_write');
    assert.ok(prompt && write, JSON.stringify(ev.map((e) => [e.session_id, e.type])));
    assert.strictEqual(prompt.cwd, target);
    assert.strictEqual(write.cwd, target);
    const none = ev.find((e) => e.session_id === 'ses_ws_nocwd' && e.type === 'file_write');
    assert.ok(none && !('cwd' in none), 'no cwd in the payload: no field');
  } finally {
    rmrf(base);
  }
});

// --- the one proof, read from the event log -----------------------------------

const T0 = Date.parse('2026-12-03T12:00:00.000Z');
const ts = (s) => new Date(T0 + s * 1000).toISOString();
const SID = 'ses_ws_proof';

function scene() {
  const base = tmpDir();
  const root = real(base);
  const watch = (s, says, over = {}) => ({ ts: ts(s), session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'sentinel_watch', says, root, watched_as: 'project', watchers: 3, pid: 1, ...(says === 'started' ? { beat_ms: 60000, exclusions: ['.git/', 'node_modules/'] } : {}), ...over });
  const prompt = (s, over = {}) => ({ ts: ts(s), session_id: SID, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'p', cwd: root, ...over });
  const write = (s, p, over = {}) => ({ ts: ts(s), session_id: SID, turn_id: 't1', agent: 'claude-code', source: 'hook', failed: false, type: 'file_write', path: path.isAbsolute(p) ? p : path.join(root, p), diff: '', cwd: root, ...over });
  return { base, root, watch, prompt, write };
}

it('W-D4: a hooks-only session whose writes fall inside the rows of its project folder is proven', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, watch, prompt, write } = scene();
  try {
    const p = watchFromEvents([watch(0, 'started'), prompt(5), write(10, 'a.js'), watch(60, 'tick'), write(100, 'src/b.js'), watch(120, 'tick'), watch(130, 'exited', { reason: 'stopped by SIGINT' })], SID);
    assert.strictEqual(p.proven, true, p.sentence);
    assert.deepStrictEqual(p.unproven_edits, []);
    assert.ok(p.sentence.startsWith('Watcher: proven on: its rows show the Sentinel watching the project folder'), p.sentence);
    assert.strictEqual(p.route, 'watch');
  } finally {
    rmrf(base);
  }
});

it('W-D4: no row for the project folder: unproven, and the sentence names orunmila watch; a row for a subfolder proves nothing', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, root, watch, prompt, write } = scene();
  try {
    const none = watchFromEvents([prompt(5), write(10, 'a.js')], SID);
    assert.strictEqual(none.proven, false);
    assert.strictEqual(none.why, 'no_rows');
    assert.ok(none.sentence.includes('orunmila watch'), none.sentence);
    const sub = watchFromEvents([watch(0, 'started', { root: path.join(root, 'sub') }), prompt(5), write(10, 'sub/a.js')], SID);
    assert.strictEqual(sub.proven, false, 'a watch of a subfolder is not a watch of the project');
    assert.strictEqual(sub.why, 'no_rows');
  } finally {
    rmrf(base);
  }
});

it('W-D4: an edit in a lapse longer than twice the heartbeat plus 5 s, or after the watch exited, is unproven and named', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, watch, prompt, write } = scene();
  try {
    const p = watchFromEvents([watch(0, 'started'), prompt(1), write(10, 'ok.js'), watch(60, 'tick'), write(200, 'late.js'), watch(400, 'tick'), watch(410, 'exited'), write(500, 'after.js')], SID);
    assert.strictEqual(p.proven, false);
    assert.strictEqual(p.why, 'edits_outside_watch');
    assert.deepStrictEqual(p.unproven_edits, ['late.js', 'after.js']);
    const open = watchFromEvents([watch(0, 'started'), prompt(1), write(124, 'in.js'), write(126, 'out.js')], SID);
    assert.deepStrictEqual(open.unproven_edits, ['out.js'], 'a watch with no exited row (a kill no handler saw) covers 2 x 60 s + 5 s after its last row, no more');
  } finally {
    rmrf(base);
  }
});

it('W-D4/W-D6: edits outside the project, in a folder skipped by design, or that failed do not decide the proof; outside folders are named with the intake as the way to watch them', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, root, watch, prompt, write } = scene();
  const elsewhere = path.join(path.dirname(root), 'elsewhere-ws', 'n.md');
  try {
    const p = watchFromEvents([watch(0, 'started'), watch(5, 'exited'), prompt(6), write(30, elsewhere), write(31, 'node_modules/p/i.js'), write(32, 'x.js', { failed: true })], SID);
    assert.strictEqual(p.proven, true, p.sentence);
    assert.deepStrictEqual(p.skipped_edits, ['node_modules/p/i.js']);
    assert.strictEqual(p.outside.length, 1);
    assert.ok(p.outside_sentence.includes('orunmila install --intake'), p.outside_sentence);
  } finally {
    rmrf(base);
  }
});

it("W-D3: a session whose events name no working folder is unproven, and says why; a relative write is read against its event's folder", () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, root, watch, prompt, write } = scene();
  try {
    const p = watchFromEvents([watch(0, 'started'), prompt(5, { cwd: undefined }), write(10, 'a.js', { cwd: undefined })], SID);
    assert.strictEqual(p.proven, false);
    assert.ok(p.sentence.includes('names no project folder'), p.sentence);
    const rel = watchFromEvents([watch(0, 'started'), watch(5, 'exited'), prompt(6), write(10, 'b.js', { path: 'b.js' })], SID);
    assert.deepStrictEqual(rel.unproven_edits, ['b.js'], 'b.js, read against ' + root + ', is inside and after the exit');
    assert.strictEqual(watchFromEvents([watch(0, 'started')], 'ses_none'), null, 'no event for the session: nothing to read');
  } finally {
    rmrf(base);
  }
});

it("W-D4: a command's text naming a write target outside the project is named as such; a project folder deleted since is still read (the platform's case rule)", () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, root, watch, prompt, write } = scene();
  const outsideFile = path.join(path.dirname(root), 'elsewhere-cmd', 'log.txt');
  const cmd = { ts: ts(20), session_id: SID, turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'command_run', command: `echo hi > ${outsideFile}`, exit_code: 0, cwd: root };
  const evs = [watch(0, 'started'), prompt(5), write(10, 'a.js'), cmd, watch(60, 'tick')];
  const p = watchFromEvents(evs, SID);
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.outside.map((o) => o.how), ['named']);
  rmrf(base);
  const gone = watchFromEvents(evs, SID);
  assert.strictEqual(gone.proven, true, 'the folder deleted since: read with the platform default, the same answer');
});

it('W-D4: readEvents leaves out a half-written line, keeps what it read while the file is unchanged, and gives [] with no log', () => {
  const { readEvents } = require('../src/opon/watch/from-events');
  const base = tmpDir();
  try {
    assert.deepStrictEqual(readEvents(base), []);
    fs.writeFileSync(path.join(base, 'events.jsonl'), '{"a":1}\n{"b":\n');
    const first = readEvents(base);
    assert.deepStrictEqual(first, [{ a: 1 }]);
    assert.strictEqual(readEvents(base), first, 'the same array while the file is unchanged');
  } finally {
    rmrf(base);
  }
});

it('W-D11: on the watch route a command the agent ran at a time no row covers is unproven too (a command can change files); one run while watched is proven', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, root, watch, prompt } = scene();
  const cmd = (s, text) => ({ ts: ts(s), session_id: SID, turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'command_run', command: text, exit_code: 0, cwd: root });
  try {
    // The cold verify's case: a shell write, no file-edit tool, before any watcher ran; rows only later in the log.
    const before = watchFromEvents([prompt(1), cmd(2, 'echo hi > notes.txt'), watch(500, 'started'), watch(560, 'tick')], SID);
    assert.strictEqual(before.proven, false, before.sentence);
    assert.deepStrictEqual(before.unproven_commands, ['echo']);
    assert.ok(before.sentence.startsWith('Watcher: unproven for 1 agent command: at its time no row shows the Sentinel watching (the command echo).'), before.sentence);
    const after = watchFromEvents([watch(0, 'started'), watch(10, 'exited'), prompt(20), cmd(21, 'echo hi > notes.txt')], SID);
    assert.strictEqual(after.proven, false, 'a command after the watcher stopped');
    const during = watchFromEvents([watch(0, 'started'), prompt(5), cmd(6, 'echo hi > notes.txt'), watch(60, 'tick')], SID);
    assert.strictEqual(during.proven, true, during.sentence);
    assert.ok(during.sentence.includes('whenever the agent edited a file in it or ran a command'), during.sentence);
    const { watchProof } = require('../src/opon/watch/proof');
    const intake = watchProof({ header: { project_root: root, config: { exclusions: [] } }, marks: [{ source: 'hook', target: { kind: 'command', text: 'echo x' }, says: 'exited', mono_ns: '5', detail: {} }, { source: 'process', target: { kind: 'process', name: 'sentinel' }, says: 'started', mono_ns: String(10n ** 12n), detail: { root, watchers: 1, beat_ms: 60000 } }] });
    assert.strictEqual(intake.proven, true, "the intake route's rule is unchanged: its rows are the session's own");
  } finally {
    rmrf(base);
  }
});

it('W-D9 (corrected): after a prune the kept session stays proven: the row that opens its watch is kept', () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const { base, watch, prompt, write } = scene();
  const home = path.join(base, 'home');
  const prev = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = home;
  delete require.cache[require.resolve('../src/store/eventlog')];
  try {
    const eventlog = require('../src/store/eventlog');
    fs.mkdirSync(home, { recursive: true });
    const old = { ...prompt(1), session_id: 'ses_old' };
    const evs = [watch(0, 'started'), old, prompt(30), write(40, 'a.js'), watch(60, 'tick')];
    fs.writeFileSync(path.join(home, 'events.jsonl'), evs.map((e) => JSON.stringify(e) + '\n').join(''));
    assert.strictEqual(watchFromEvents(eventlog.readAll(), SID).proven, true, 'proven before the prune');
    eventlog.pruneToRecentSessions(1);
    const left = eventlog.readAll();
    assert.ok(!left.some((e) => e.session_id === 'ses_old'), 'the old session went');
    assert.strictEqual(watchFromEvents(left, SID).proven, true, 'still proven after it: ' + JSON.stringify(left.map((e) => [e.type, e.says || ''])));
  } finally {
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    delete require.cache[require.resolve('../src/store/eventlog')];
    rmrf(base);
  }
});

// --- every surface reads the same answer ----------------------------------------

it('W-D4: with no intake log, the session facts (trail page, orunmila html, the dashboard) read the rows from the event log: Clean when proven, Unproven when not', () => {
  const { sessionFacts } = require('../src/render/session-facts');
  const { renderSessionHtml, headerVerdict } = require('../src/render/html');
  const { base, watch, prompt, write } = scene();
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  try {
    const put = (evs) => fs.writeFileSync(path.join(home, 'events.jsonl'), evs.map((e) => JSON.stringify(e) + '\n').join(''));
    put([watch(0, 'started'), prompt(5), write(10, 'a.js'), watch(60, 'tick')]);
    const f = sessionFacts(home, SID);
    assert.strictEqual(f.watch && f.watch.proven, true, JSON.stringify(f.watch));
    const page = renderSessionHtml(SID, reports, null, f);
    assert.ok(page.includes('>Clean</span>') && page.includes('Watcher: proven on'), 'the trail page: Clean');
    assert.strictEqual(headerVerdict({ verified: 1 }, f.watch).txt, 'Clean', "the dashboard's card");
    put([prompt(5), write(10, 'a.js')]);
    const g = sessionFacts(home, SID);
    assert.strictEqual(g.watch.proven, false);
    assert.ok(renderSessionHtml(SID, reports, null, g).includes('>Unproven</span>'));
    assert.strictEqual(headerVerdict({ verified: 1 }, g.watch).txt, 'Unproven');
  } finally {
    rmrf(base);
  }
});

it("W-D4: a session whose intake log is there but does not verify is never read from the event log instead: it stays unproven", () => {
  const { sessionFacts } = require('../src/render/session-facts');
  const { base, watch, prompt, write } = scene();
  const home = path.join(base, 'home');
  try {
    fs.mkdirSync(path.join(home, 'sessions', SID), { recursive: true });
    fs.writeFileSync(path.join(home, 'sessions', SID, 'raw.jsonl'), '{"not":"a chained log"}\n');
    fs.writeFileSync(path.join(home, 'events.jsonl'), [watch(0, 'started'), prompt(5), write(10, 'a.js'), watch(60, 'tick')].map((e) => JSON.stringify(e) + '\n').join(''));
    assert.strictEqual(sessionFacts(home, SID).watch, null, 'the broken intake log gives no watch; the event log, which keeps no chain, does not stand in for it');
  } finally {
    rmrf(base);
  }
});

it('W-D7: the route to a proven session names orunmila watch first, then the intake', () => {
  const { renderSessionHtml, PROVEN_ROUTE } = require('../src/render/html');
  assert.strictEqual(PROVEN_ROUTE, 'For a proven session, keep orunmila watch running in the project folder while the agent works, or record it through the intake (orunmila install --intake, then orunmila intake start).');
  const html = renderSessionHtml('ses_x', [], null, { witnesses: null, judge: null, watch: null });
  assert.ok(html.includes('keep <code>orunmila watch</code> running in the project folder'), html.slice(html.indexOf('Watcher:'), html.indexOf('Watcher:') + 400));
});

it('W-D9: prune keeps the watch rows from the earliest kept event on, so a kept session stays proven', () => {
  const base = tmpDir();
  const home = path.join(base, 'home');
  const prev = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = home;
  delete require.cache[require.resolve('../src/store/eventlog')];
  try {
    const eventlog = require('../src/store/eventlog');
    const w = (s, says) => ({ ts: ts(s), session_id: null, type: 'sentinel_watch', says, root: '/r', watchers: 1 });
    const e = (s, sid) => ({ ts: ts(s), session_id: sid, turn_id: 't1', type: 'user_prompt', text: 'p' });
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'events.jsonl'), [w(0, 'started'), e(1, 'old'), w(60, 'tick'), e(100, 'new'), w(120, 'tick'), { ts: ts(121), session_id: null, source: 'fs-sentinel', type: 'file_write', path: '/r/x' }].map((x) => JSON.stringify(x) + '\n').join(''));
    const res = eventlog.pruneToRecentSessions(1);
    assert.deepStrictEqual(res.removedSessions, ['old']);
    const left = eventlog.readAll();
    assert.deepStrictEqual(left.map((x) => [x.type, x.says || x.session_id, x.ts]), [['sentinel_watch', 'tick', ts(60)], ['user_prompt', 'new', ts(100)], ['sentinel_watch', 'tick', ts(120)], ['file_write', null, ts(121)]], 'the watch opener and later watch row stay; a later disk write is retained without assigning it to the session');
  } finally {
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    delete require.cache[require.resolve('../src/store/eventlog')];
    rmrf(base);
  }
});

// --- end to end: the Quickstart route, the real commands -------------------------

it('the Quickstart route end to end: orunmila watch-fs running while the real hooks record a turn gives a trail page that reads Clean and says the watch is proven; a turn after it stopped reads Unproven', async () => {
  const base = tmpDir();
  const home = path.join(base, 'home');
  const { target, link } = linkedProject(base);
  const env = { ...process.env, ORUNMILA_HOME: home, ORUNMILA_WATCH_BEAT_MS: '300' };
  delete env.ORUNMILA_WATCH_ROWS;
  const hook = (name, payload) => run(`src/capture/claude-code/${name}.js`, { input: JSON.stringify({ cwd: link, ...payload }), env, cwd: link });
  const turn = (sid, file) => {
    hook('user-prompt-submit', { session_id: sid, hook_event_name: 'UserPromptSubmit', prompt: `update ${file}` });
    hook('pre-tool-use', { session_id: sid, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(link, file), content: 'one\n' }, tool_use_id: `c-${file}` });
    fs.writeFileSync(path.join(target, file), BODY.replace('a + b', 'a * b + 1')); // a real edit: a line of logic changed
    hook('post-tool-use', { session_id: sid, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(link, file), content: 'one\n' }, tool_response: {}, tool_use_id: `c-${file}` });
    hook('stop', { session_id: sid, hook_event_name: 'Stop', last_assistant_message: `I updated total() in ${file}.` });
  };
  const BODY = 'export function total(a, b) {\n  const sum = a + b;\n  return sum;\n}\n';
  for (const f of ['a.js', 'b.js']) fs.writeFileSync(path.join(target, f), BODY); // there before the watch, as a project's files are
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'watch-fs', '--root', link], { env, cwd: link, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = new Promise((r) => child.on('exit', r));
  try {
    assert.ok(await until(() => rowsOf(home).some((r) => r.says === 'started')), 'the watcher wrote its started row: ' + out);
    turn('ses_ws_e2e_on', 'a.js');
    assert.ok(await until(() => rowsOf(home).filter((r) => r.says === 'tick').length >= 1), 'a heartbeat after the turn');
    child.kill('SIGINT');
    await exited;
    assert.ok(out.includes('watch rows'), 'the command says it writes its rows: ' + out);
    if (!WINDOWS) assert.strictEqual(rowsOf(home).pop().says, 'exited', 'SIGINT: the exited row (Windows cannot hand SIGINT to a handler)');
    // Windows: another process's SIGINT ends the watcher with no handler run, so no exited row (W-D5); the proof then
    // reads the watch as open for twice the heartbeat plus 5 s after its last row. The next turn waits that out, so it
    // falls where no row covers it (CI run 47172866664 ran it inside the allowance on Node 18, 20 and 22: read Clean).
    if (WINDOWS) await sleep(2 * 300 + 5000 + 1500);
    turn('ses_ws_e2e_off', 'b.js');
    const page = (sid) => {
      const file = path.join(base, `${sid}.html`);
      const r = run('bin/orunmila.js', { args: ['trail', '--session', sid, '--out', file], env, cwd: base });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      const html = fs.readFileSync(file, 'utf8');
      return html.slice(html.indexOf('<div class="verdict">'), html.indexOf('Files worth a look'));
    };
    const on = page('ses_ws_e2e_on');
    // The edit must count as inside the project, or "proven" is vacuous: on Windows an 8.3 short name once made it read
    // as outside, so both sessions read proven with nothing proven (CI run 47194119794).
    assert.ok(!on.includes('Outside the project'), 'the edit is read inside the project: ' + JSON.stringify(on));
    assert.ok(on.includes('Watcher: proven on'), JSON.stringify(on));
    assert.ok(on.includes('>Clean</span>'), JSON.stringify(on));
    const off = page('ses_ws_e2e_off');
    assert.ok(off.includes('>Unproven</span>') && off.includes('Watcher: unproven for 1 agent edit'), JSON.stringify(off));
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    rmrf(base);
  }
});

it('ORUNMILA_WATCH_ROWS=0: orunmila watch-fs says it writes no rows, and writes none', () => {
  const base = tmpDir();
  const home = path.join(base, 'home');
  try {
    const { runUntil } = require('./helpers');
    const r = runUntil('bin/orunmila.js', { args: ['watch-fs', '--root', base], env: { ORUNMILA_HOME: home, ORUNMILA_WATCH_ROWS: '0' }, ms: 1500 });
    assert.ok(r.stdout.includes('ORUNMILA_WATCH_ROWS=0'), r.stdout + r.stderr);
    assert.strictEqual(rowsOf(home).length, 0);
  } finally {
    rmrf(base);
  }
});

runAll('watch-standalone');
