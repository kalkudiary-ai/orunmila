// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/follow.js — W2 (fix round 3, 2026-12-02; LD416 item 15: "let the end user make that decision"): the Sentinel
 * follows the agent. Inside the project, a folder the Sentinel skips by design is watched from the agent's first write
 * there (that folder only, not what is under it), so nothing the agent writes inside the project goes unwatched from then
 * on. Outside the project, a folder the agent writes in is watched only when the user chose it (`orunmila install
 * --with-follow-outside`), and the agent's memory folder only when the user chose that (`--with-watch-memory`); a folder
 * too broad to watch (the file system's root, the home folder or one above it, one holding the project) never is. Every
 * such watch has its rows (W1), and the report names each folder outside the project the agent wrote in, watched or not.
 * Real fs.watch on throwaway folders; hand-built payloads in Claude Code's shapes; made-up contents. Paths are compared as
 * the intake records them (`/` on every OS; an outside path absolute, a drive letter on Windows).
 */

const { assert, fs, os, path, tmpDir, rmrf, sleep, awaitWatching, slash, it, runAll } = require('./helpers');
const { createRouter, tooBroad } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');

const SRC = path.join(__dirname, '..', 'src');

function setup(over = {}) {
  const base = fs.realpathSync(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src'));
  const home = path.join(base, 'home');
  const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, ...over });
  const marks = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).slice(1);
  const rows = (id) => marks(id).filter((m) => m.target && m.target.name === 'sentinel');
  return { base, root, home, router, marks, rows, done: () => (router.stop('test'), rmrf(base)) };
}

/** The agent's Write of `file`, as Claude Code sends it: PreToolUse, the file written, PostToolUse. */
function write(t, sid, file, text, extra = {}) {
  const b = { session_id: sid, transcript_path: extra.transcript || path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, tool_name: 'Write', tool_input: { file_path: file, content: text }, tool_use_id: `w_${path.basename(file)}` };
  t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: {} }, { channel: 'command' });
}
const prompt = (t, sid, extra = {}) => t.router.payload({ session_id: sid, transcript_path: extra.transcript || path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });

it('W2: inside the project, the agent\'s write into a folder skipped by design starts a watch of that folder, with its rows; a later change there is a Sentinel mark on the project\'s path', async () => {
  const t = setup();
  try {
    prompt(t, 'ses_in');
    write(t, 'ses_in', path.join(t.root, 'dist', 'a.js'), 'one');
    const started = t.rows('ses_in').filter((m) => m.says === 'started');
    assert.deepStrictEqual(started.map((m) => [m.detail.root, m.detail.watched_as]), [[t.root, 'project'], [path.join(t.root, 'dist'), 'followed']]);
    const seen = (p) => t.marks('ses_in').some((m) => m.source === 'sentinel' && m.target.path === 'dist/' + path.basename(p) && !m.target.outside);
    assert.ok(await awaitWatching(path.join(t.root, 'dist'), seen), 'a change in the followed folder, recorded on its path inside the project');
    write(t, 'ses_in', path.join(t.root, 'dist', 'b.js'), 'two');
    assert.strictEqual(t.rows('ses_in').filter((m) => m.says === 'started').length, 2, 'one watch per folder: a second write there starts none');
  } finally {
    t.done();
  }
});

it('W2: outside the project, a folder the agent writes in is watched only when the user chose it; then its later changes are recorded with their full path, outside', async () => {
  for (const on of [true, false]) {
    const t = setup({ followOutside: on });
    const notes = path.join(t.base, 'notes');
    try {
      prompt(t, 'ses_out');
      write(t, 'ses_out', path.join(notes, 'todo.md'), 'first');
      const followed = t.rows('ses_out').filter((m) => m.says === 'started' && m.detail.watched_as === 'followed');
      assert.deepStrictEqual(followed.map((m) => m.detail.root), on ? [notes] : [], `followOutside ${on}`);
      const seen = (p) => t.marks('ses_out').some((m) => m.source === 'sentinel' && m.target.outside === true && m.target.path === slash(p));
      if (on) assert.ok(await awaitWatching(notes, seen), 'a later change there is a Sentinel mark, outside, by its full path');
      else {
        fs.writeFileSync(path.join(notes, 'later.md'), 'x');
        await sleep(500);
        assert.deepStrictEqual(t.marks('ses_out').filter((m) => m.source === 'sentinel' && m.target.outside), [], 'not chosen: not watched');
      }
    } finally {
      t.done();
    }
  }
});

it("W2: with the memory folder chosen, the agent's memory folder (beside its transcript) is watched from the session's first payload, and a change there is recorded; not chosen, it is not", async () => {
  for (const on of [true, false]) {
    const t = setup({ watchMemory: on });
    const proj = path.join(t.base, 'claude', 'projects', 'slug');
    const memory = path.join(proj, 'memory');
    fs.mkdirSync(memory, { recursive: true });
    try {
      prompt(t, 'ses_mem', { transcript: path.join(proj, 'ses_mem.jsonl') });
      const rows = t.rows('ses_mem').filter((m) => m.says === 'started' && m.detail.watched_as === 'memory');
      assert.deepStrictEqual(rows.map((m) => m.detail.root), on ? [memory] : [], `watchMemory ${on}`);
      if (on) {
        const seen = (p) => t.marks('ses_mem').some((m) => m.source === 'sentinel' && m.target.outside === true && m.target.path === slash(p));
        assert.ok(await awaitWatching(memory, seen), "a change in the agent's memory folder is a Sentinel mark");
      }
    } finally {
      t.done();
    }
  }
});

it('W2: a folder too broad to follow is never watched: the file system\'s root, the home folder or one above it, the project or one above it', () => {
  const root = path.join(path.sep, 'w', 'project');
  const home = path.join(path.sep, 'h', 'me');
  const args = { root, home };
  assert.strictEqual(tooBroad(path.parse(root).root, args), true, 'the file system root');
  assert.strictEqual(tooBroad(home, args), true, 'the home folder');
  assert.strictEqual(tooBroad(path.dirname(home), args), true, 'above the home folder');
  assert.strictEqual(tooBroad(path.dirname(root), args), true, 'the folder holding the project');
  assert.strictEqual(tooBroad(path.join(home, 'notes'), args), false, 'a folder in the home folder');
  assert.strictEqual(tooBroad(path.join(path.sep, 'w', 'other'), args), false, 'a sibling of the project');
  if (process.platform === 'win32') assert.strictEqual(tooBroad('C:\\', { root: 'C:\\w\\p', home: 'C:\\Users\\me' }), true, 'a drive root');
});

it("W2: replay reads an outside edit in a folder the rows say was followed, with no Sentinel mark, as saw_nothing; before the row, out of scope", () => {
  const { makeLog, M } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const base = tmpDir();
  try {
    const s = makeLog(base, {});
    const out = (ms, call, file) => [M.started(ms, call, { kind: 'file', path: file, outside: true }), { ...M.edited(ms + 10, call, file), target: { kind: 'file', path: file, outside: true } }];
    s.append(M.prompted(0));
    for (const m of out(100, 'e1', '/made/up/notes/a.md')) s.append(m);
    s.append({ ...M.watchStarted(200, '/made/up/notes'), detail: { root: '/made/up/notes', watched_as: 'followed', watchers: 1, beat_ms: 60000 } });
    for (const m of out(300, 'e2', '/made/up/notes/b.md')) s.append(m);
    for (const m of out(400, 'e3', '/made/up/notes/deeper/c.md')) s.append(m);
    s.append(M.turnEnded(500));
    s.append(M.tick(30000));
    const r = replayFolder(s.dir);
    assert.strictEqual(r.ok, true, r.words);
    const odus = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    const ws = (p) => {
      const o = odus.find((x) => x.target && x.target.path === p);
      return [o.witness_status.sentinel.status, o.witness_status.sentinel.scope];
    };
    assert.deepStrictEqual(ws('/made/up/notes/a.md'), ['out_of_scope', 'outside_root'], 'before the watch');
    assert.deepStrictEqual(ws('/made/up/notes/b.md'), ['saw_nothing', undefined], 'in the followed folder, after its row');
    assert.deepStrictEqual(ws('/made/up/notes/deeper/c.md'), ['out_of_scope', 'outside_root'], 'a followed folder is that folder only');
  } finally {
    rmrf(base);
  }
});

it('W2: the report names each folder outside the project the agent wrote in, watched or not, and how to choose to watch them', () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const S = 1000000000n;
  const at = (sec) => String(1000n * S + BigInt(sec) * S);
  const header = { session_id: 's', project_root: '/made/up/project', config: { exclusions: [] } };
  const row = (sec, root, as) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says: 'started', mono_ns: at(sec), detail: { root, watched_as: as, watchers: 1, beat_ms: 60000 } });
  const w = (sec, p) => ({ source: 'hook', target: { kind: 'file', path: p, outside: true }, says: 'created', mono_ns: at(sec), detail: {} });
  const cmd = (sec, text) => ({ source: 'hook', target: { kind: 'command', text }, says: 'exited', mono_ns: at(sec), detail: { exit_status: 'pass' } });
  const p = watchProof({ header, marks: [row(0, '/made/up/project', 'project'), row(1, '/made/up/notes', 'followed'), w(2, '/made/up/notes/a.md'), w(3, '/made/up/scratch/b.txt'), cmd(4, 'echo hi > /made/up/logs/run.log && tee -a /made/up/notes/c.md < x')] });
  assert.deepStrictEqual(p.outside, [
    { folder: '/made/up/notes', how: 'edited', watched: 'followed' },
    { folder: '/made/up/scratch', how: 'edited', watched: null },
    { folder: '/made/up/logs', how: 'named', watched: null },
  ]);
  assert.strictEqual(
    p.outside_sentence,
    'Outside the project the agent wrote in 3 folders: /made/up/notes (watched: followed), /made/up/scratch (not watched), /made/up/logs (named as a write target in a command\'s text, not seen written; not watched). A folder outside the project is watched only if you choose: orunmila install --with-follow-outside (and --with-watch-memory for the agent\'s memory folder).',
  );
  const marks = [row(0, '/made/up/project', 'project'), w(2, '/made/up/scratch/b.txt')];
  const { buildReport, renderText } = require('../src/babalawo/report');
  assert.ok(renderText(buildReport({ header, marks, odus: [], verdicts: [] })).includes('Outside the project the agent wrote in 1 folder: /made/up/scratch (not watched).'), 'the report says it');
  const { renderSessionHtml } = require('../src/render/html');
  assert.ok(renderSessionHtml('s', [], null, { witnesses: null, judge: null, watch: watchProof({ header, marks }) }).includes('Outside the project the agent wrote in 1 folder'), 'and the page');
});

it('W2: followOutsideOn and watchMemoryOn are off unless chosen, by the switch or the environment (which wins)', () => {
  const { followOutsideOn, watchMemoryOn, setFollowOutside, setWatchMemory } = require('../src/opon/intake/switches');
  const home = tmpDir();
  try {
    assert.deepStrictEqual(followOutsideOn({}, home), { on: false, from: 'default' });
    assert.deepStrictEqual(watchMemoryOn({}, home), { on: false, from: 'default' });
    setFollowOutside(home, true);
    setWatchMemory(home, true);
    assert.deepStrictEqual(followOutsideOn({}, home), { on: true, from: 'switch' });
    assert.deepStrictEqual(watchMemoryOn({}, home), { on: true, from: 'switch' });
    assert.deepStrictEqual(followOutsideOn({ ORUNMILA_FOLLOW_OUTSIDE: '0' }, home), { on: false, from: 'environment' });
    assert.deepStrictEqual(watchMemoryOn({ ORUNMILA_WATCH_MEMORY: '0' }, home), { on: false, from: 'environment' });
  } finally {
    rmrf(home);
  }
  void os;
});

it("R3d-4 (#17): the install's offers to watch the memory folder and folders outside the project say they work only through the intake's record", () => {
  const { spawnSync } = require('child_process');
  const base = fs.realpathSync(tmpDir()); // a scratch project outside any repository: install writes its .claude settings
  try {
    const env = { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: path.join(base, 'oh'), ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0' };
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'install', '--gate-only'], { cwd: base, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('orunmila install --with-watch-memory') && r.stdout.includes('orunmila install --with-follow-outside'), 'both offers shown');
    assert.ok(r.stdout.includes("Each works only for sessions the intake records (orunmila install --intake, then orunmila intake start); the Stain Map's hooks alone do not run the Sentinel's watch."), r.stdout);
  } finally {
    rmrf(base);
  }
});

runAll('follow');
