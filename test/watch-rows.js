// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-rows.js — W1 (fix round 3, 2026-12-02): the Sentinel proves it was on. For each folder it watches for a
 * session, the session's own log gets a row when the watch starts, a heartbeat row while it lasts, and a row when it
 * stops (`process` marks on the target { kind: process, name: sentinel }, each naming its root). A session whose log
 * holds no such row never reads as clean: it reads as unproven. Throwaway folders; hand-built payloads in the shapes
 * Claude Code sends; made-up text. The router's watcher is the real one (fs.watch), on every operating system: the
 * rows name the root as the intake resolved it (a drive letter and `\` on Windows, `/` elsewhere), read back the same.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { compile, closed } = require('../src/verify/schema');

const markSchema = compile(closed(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'))));
const MS = 1000000n;

function routerWith(home, over = {}) {
  let mono = 5000n * MS;
  const clock = () => ({ mono: (mono += MS).toString(), wall: new Date(Date.UTC(2026, 11, 2, 9, 0, 0)).toISOString() });
  const jump = (ms) => (mono += BigInt(ms) * MS);
  const router = createRouter({ home, clock, checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [], sentinel: true, ...over });
  return { router, jump };
}

const records = (home, sid) => fs.readFileSync(path.join(home, 'sessions', sid, 'raw.jsonl'), 'utf8').split('\n').slice(1, -1).map((l) => JSON.parse(l));
const rows = (recs) => recs.filter((m) => m.source === 'process' && m.target && m.target.kind === 'process' && m.target.name === 'sentinel');
const prompt = (sid, cwd) => ({ session_id: sid, transcript_path: '/tmp/no-transcript.jsonl', cwd, hook_event_name: 'UserPromptSubmit', prompt: 'go' });

it('W1: with watch rows on, a session gets a started row per watched root, a heartbeat each beat, and an exited row at its end; every row is a mark the spec declares', () => {
  const base = fs.realpathSync(tmpDir());
  const project = path.join(base, 'project');
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  const home = path.join(base, 'home');
  const { router, jump } = routerWith(home, { watchRows: true, watchBeatMs: 60000 });
  try {
    assert.strictEqual(router.payload(prompt('ses_w1', project), { channel: 'command' }).ok, true);
    jump(61000);
    router.poll();
    jump(1000);
    router.poll(); // within the beat: no second heartbeat
    jump(60000);
    router.poll();
    router.payload({ session_id: 'ses_w1', transcript_path: '/tmp/no-transcript.jsonl', cwd: project, hook_event_name: 'SessionEnd', reason: 'exit' }, { channel: 'command' });
    jump(61000);
    router.poll(); // after the end: no heartbeat
    const recs = records(home, 'ses_w1');
    const r = rows(recs);
    assert.deepStrictEqual(r.map((m) => m.says), ['started', 'tick', 'tick', 'exited'], JSON.stringify(r));
    for (const m of r) {
      assert.strictEqual(m.detail.root, project, 'each row names its root as the intake resolved it');
      assert.deepStrictEqual(markSchema(m), [], `${m.says}: ${JSON.stringify(markSchema(m))}`);
    }
    assert.ok(r[0].detail.watchers >= 2, 'the started row counts the folders watched (the root and src/): ' + r[0].detail.watchers);
    assert.strictEqual(r[0].detail.beat_ms, 60000);
    assert.strictEqual(r[0].detail.watched_as, 'project');
    assert.ok(r[1].detail.watchers >= 2, 'a heartbeat says the watch still holds its folders');
    assert.deepStrictEqual([r[3].detail.exit_status, r[3].detail.reason], ['pass', 'the session ended']);
    const end = recs.findIndex((m) => m.says === 'ended' && m.target.kind === 'session');
    assert.ok(recs.indexOf(r[3]) > end, 'the watch ends after the session end mark');
  } finally {
    router.stop('test');
    rmrf(base);
  }
});

it('W1: a session released for quiet gets its exited row before the intake lets it go; a stop writes one in each session still watched, before the closing note', () => {
  const base = fs.realpathSync(tmpDir());
  const project = path.join(base, 'project');
  fs.mkdirSync(project, { recursive: true });
  const home = path.join(base, 'home');
  const { router, jump } = routerWith(home, { watchRows: true, watchBeatMs: 600000, releaseMs: 1000 });
  router.payload(prompt('ses_rel', project), { channel: 'command' });
  jump(2000);
  router.poll();
  const rel = records(home, 'ses_rel');
  const says = rel.map((m) => `${m.source}:${m.says}:${(m.target && m.target.name) || ''}`);
  assert.deepStrictEqual(says.slice(-2), ['process:exited:sentinel', 'process:exited:intake'], says.join(' '));
  assert.strictEqual(rows(rel)[1].detail.reason, 'released: the intake let the session go');
  router.payload(prompt('ses_stop', project), { channel: 'command' });
  router.stop('test');
  const st = records(home, 'ses_stop').map((m) => `${m.source}:${m.says}:${(m.target && m.target.name) || ''}`);
  assert.deepStrictEqual(st.slice(-2), ['process:exited:sentinel', 'process:exited:intake'], st.join(' '));
  rmrf(base);
});

it('W1: with watch rows off (the router\'s default), no row is written, as before', () => {
  const base = fs.realpathSync(tmpDir());
  const project = path.join(base, 'project');
  fs.mkdirSync(project, { recursive: true });
  const home = path.join(base, 'home');
  const { router, jump } = routerWith(home, {});
  try {
    router.payload(prompt('ses_off', project), { channel: 'command' });
    jump(120000);
    router.poll();
    assert.deepStrictEqual(rows(records(home, 'ses_off')), []);
  } finally {
    router.stop('test');
    rmrf(base);
  }
});

it('W1: the Sentinel says how many folders it holds for a root, and 0 for one it does not watch', () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const base = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(base, 'a', 'b'), { recursive: true });
  const s = createSentinels({ clock: () => ({ mono: '1', wall: 'x' }), key: Buffer.alloc(32, 1), diffOf: () => '', emit: () => {} });
  try {
    s.watch(base, 1000);
    assert.strictEqual(s.health(base).watchers, 3);
    assert.strictEqual(s.health(path.join(base, 'nope')).watchers, 0);
  } finally {
    s.stop();
    rmrf(base);
  }
});

it('W1: the Ọpọ́n reads watch rows as it reads ticks: they move time and make no odù of their own', () => {
  const { makeLog, M } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const base = tmpDir();
  try {
    const s = makeLog(base, {});
    const started = s.append(M.watchStarted(0, s.root));
    s.append(M.prompted(10));
    s.append(M.edited(100, 'e1', 'src/a.ts'));
    const ended = s.append({ ...M.watchStarted(200, s.root), says: 'exited', detail: { root: s.root, exit_status: 'pass', reason: 'the session ended', watchers: 1 } });
    s.append(M.turnEnded(300));
    s.append(M.tick(20000));
    const r = replayFolder(s.dir);
    assert.strictEqual(r.ok, true, r.words);
    const odus = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    const cited = new Set(odus.flatMap((o) => o.mark_seqs));
    assert.ok(!cited.has(started) && !cited.has(ended), 'no odù names a watch row: ' + JSON.stringify(odus.map((o) => o.mark_seqs)));
    assert.ok(odus.some((o) => o.target && o.target.path === 'src/a.ts'), 'the edit is still its own odù');
  } finally {
    rmrf(base);
  }
});

it('W1: watchRowsOn is on unless ORUNMILA_WATCH_ROWS is 0', () => {
  const { watchRowsOn } = require('../src/opon/intake/switches');
  assert.deepStrictEqual(watchRowsOn({}), { on: true, from: 'default' });
  assert.deepStrictEqual(watchRowsOn({ ORUNMILA_WATCH_ROWS: '0' }), { on: false, from: 'environment' });
  assert.deepStrictEqual(watchRowsOn({ ORUNMILA_WATCH_ROWS: '1' }), { on: true, from: 'environment' });
});

runAll('watch-rows');
