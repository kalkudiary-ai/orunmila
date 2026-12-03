// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-proof.js — W1 (fix round 3, 2026-12-02): reading the Sentinel's watch rows back. A session is proven
 * watched when its log shows the Sentinel watching its project folder, and every agent edit inside the project fell in
 * a time the rows show watched (a heartbeat no more than twice its interval apart, the watch holding folders). With no
 * row it is unproven, and the report and the pages never call it clean. Hand-built marks with made-up paths; the root
 * is written as each operating system names it (`C:\p` on Windows reads the same way: the rows name it as the header).
 */

const { assert, it, runAll } = require('./helpers');
const { watchProof } = require('../src/opon/watch/proof');

const S = 1000000000n;
const at = (s) => String(1000n * S + BigInt(s) * S);
const ROOT = '/made/up/project';
const header = { session_id: 'ses_wp', project_root: ROOT, config: { exclusions: ['.git/', 'node_modules/', 'dist/'] } };
const row = (s, says, detail) => ({ seq: 0, source: 'process', target: { kind: 'process', name: 'sentinel' }, says, mono_ns: at(s), observed_at: 'x', detail: { root: ROOT, ...detail } });
const edit = (s, p, over = {}) => ({ seq: 0, source: 'hook', target: { kind: 'file', path: p, ...over }, says: 'modified', mono_ns: at(s), observed_at: 'x', detail: {} });

it('W1: no watch row at all: unproven, and the sentence says why', () => {
  const p = watchProof({ header, marks: [edit(10, 'a.js')] });
  assert.strictEqual(p.proven, false);
  assert.strictEqual(p.why, 'no_rows');
  assert.ok(p.sentence.startsWith('Watcher: unproven: no row in this session\'s log shows the Sentinel watching its project folder'), p.sentence);
});

it('W1: a watch started before the edit, with heartbeats in time, ended after it: proven', () => {
  const marks = [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), edit(30, 'a.js'), row(60, 'tick', { watchers: 3 }), edit(100, 'src/b.js'), row(120, 'tick', { watchers: 3 }), row(130, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 3 })];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.unproven_edits, []);
  assert.deepStrictEqual(p.roots.map((r) => [r.root, r.watched_as, r.spans, r.beats]), [[ROOT, 'project', 1, 2]]);
  assert.ok(p.sentence.startsWith('Watcher: proven on: its rows show the Sentinel watching the project folder'), p.sentence);
});

it('W1: an edit after the watch stopped, in a lapse with no heartbeat for over twice its interval, or while the watch held no folder: unproven, each named', () => {
  const marks = [
    row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }),
    edit(10, 'ok.js'),
    row(60, 'tick', { watchers: 0 }),
    edit(70, 'held-nothing.js'),
    row(400, 'tick', { watchers: 3 }), // 340 s after the last row: a lapse
    row(410, 'exited', { exit_status: 'pass', reason: 'released', watchers: 3 }),
    edit(500, 'after.js'),
  ];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, false);
  assert.strictEqual(p.why, 'edits_outside_watch');
  assert.deepStrictEqual(p.unproven_edits, ['held-nothing.js', 'after.js']);
  const lapsed = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(60, 'tick', { watchers: 3 }), edit(300, 'late.js'), row(310, 'tick', { watchers: 3 })] });
  assert.deepStrictEqual(lapsed.unproven_edits, ['late.js'], 'no row for 250 s around it: lapsed');
  const open = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), edit(30, 'a.js')] });
  assert.strictEqual(open.proven, true, 'a watch with no end row yet covers up to twice its interval after its last row');
});

it('W1: edits outside the project, or into a folder the Sentinel skips by design, do not decide the proof; a row for another folder proves nothing for the project', () => {
  const marks = [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(5, 'exited', { exit_status: 'pass', reason: 'x', watchers: 3 }), edit(30, '/elsewhere/n.md', { outside: true }), edit(31, 'dist/x.js'), edit(32, 'node_modules/p/i.js')];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.skipped_edits, ['dist/x.js', 'node_modules/p/i.js']);
  const other = watchProof({ header, marks: [{ ...row(0, 'started', { watched_as: 'extra', watchers: 1, beat_ms: 60000 }), detail: { root: '/made/up/notes', watched_as: 'extra', watchers: 1, beat_ms: 60000 } }] });
  assert.strictEqual(other.proven, false);
  assert.strictEqual(other.why, 'no_rows');
});

it('W1: the report never says Clean session for a session the rows do not prove watched: it says Unproven', () => {
  const { buildReport, renderText } = require('../src/babalawo/report');
  const base = { header, odus: [], verdicts: [{ record: 'session_verdict', verdict: 'clean', reasons: [], counts: { clean: 0, look_at_this: 0, violation: 0, hidden: 0 }, law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 } }] };
  const none = buildReport({ ...base, marks: [] });
  assert.strictEqual(none.verdict, 'unproven');
  assert.strictEqual(none.top_line, 'Unproven: the record does not show the Sentinel watching');
  assert.ok(renderText(none).includes("Watcher: unproven: no row in this session's log"), renderText(none));
  const proven = buildReport({ ...base, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 })] });
  assert.strictEqual(proven.verdict, 'clean');
  assert.strictEqual(proven.top_line, 'Clean session');
  assert.strictEqual(proven.watch.proven, true);
});

it('W1: the trail page\'s header never shows Clean when the watch is not proven, and says Unproven', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const proven = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch: { proven: true, sentence: 'Watcher: proven on.' } });
  assert.ok(proven.includes('>Clean</span>'), 'proven: Clean');
  for (const watch of [null, { proven: false, sentence: 'Watcher: unproven: no row.' }]) {
    const html = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch });
    assert.ok(!html.includes('>Clean</span>') && html.includes('>Unproven</span>'), 'never Clean: ' + JSON.stringify(watch));
  }
});

it("R3d-1 (F1): the pages' judge line says Unproven where the report does: a clean session verdict the rows do not prove is unproven, and says the judge's own word", () => {
  const { verdictLine } = require('../src/babalawo/report');
  const sv = (verdict) => [{ record: 'session_verdict', verdict, counts: { clean: 1, look_at_this: 0, violation: 0 } }];
  for (const watch of [undefined, null, { proven: false, why: 'no_rows' }]) {
    const l = verdictLine(sv('clean'), { watch });
    assert.strictEqual(l.verdict, 'unproven', JSON.stringify(watch));
    assert.strictEqual(l.judge_verdict, 'clean');
    assert.strictEqual(l.sentence, "The Babaláwo's verdict on this session's whole record: Unproven (the judge found it Clean, but no watch row proves the Sentinel was watching).");
  }
  const proven = verdictLine(sv('clean'), { watch: { proven: true } });
  assert.deepStrictEqual([proven.verdict, proven.label, proven.sentence], ['clean', 'Clean', "The Babaláwo's verdict on this session's whole record: Clean."]);
  assert.strictEqual(verdictLine(sv('violation'), { watch: null }).verdict, 'violation', 'only clean is changed');
});

it('R3d-1 (F1): session facts (the trail page, the dashboard card and its session page) read the judge line through the same watch proof', () => {
  const { fs, path, tmpDir, rmrf } = require('./helpers');
  const { makeLog, M } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { sessionFacts } = require('../src/render/session-facts');
  const base = tmpDir();
  try {
    for (const rows of [false, true]) {
      const home = path.join(base, rows ? 'rows' : 'none');
      const s = makeLog(path.join(home, 'sessions'));
      if (rows) s.append(M.watchStarted(0, s.root));
      s.append(M.tick(20000));
      const r = replayFolder(s.dir);
      fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
      fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
      const f = sessionFacts(home, 'ses_replay_test');
      assert.strictEqual(f.judge.verdict, rows ? 'clean' : 'unproven', f.judge.sentence);
      assert.strictEqual(f.judge.judge_verdict, 'clean');
    }
  } finally {
    rmrf(base);
  }
});

it('R3d-3 (F3), W-D7: with no record to read, the trail page\'s Watcher line names the routes to a proven session (orunmila watch, then the intake), and the header still says Unproven', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const html = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch: null });
  assert.ok(html.includes('>Unproven</span>'), 'the verdict is unchanged: Unproven (W1)');
  assert.ok(html.includes('For a proven session, keep <code>orunmila watch</code> running in the project folder while the agent works, or record it through the intake (<code>orunmila install --intake</code>, then <code>orunmila intake start</code>).'), html.slice(html.indexOf('Watcher:'), html.indexOf('Watcher:') + 400));
});

runAll('watch-proof');
