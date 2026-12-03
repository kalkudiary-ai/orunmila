// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * demo/seed.js
 *
 * Builds a realistic, self-contained sample session and renders the REAL unified
 * report from it — `orunmila demo` is the visual demo (Phase 4.2). This is not a
 * mock-up of the HTML: it appends genuine events to an isolated event log, runs
 * the same reconciler + trail pipeline the live tool uses, and renders with the
 * same `renderSessionHtml`. So the demo page is exactly what a user gets, just
 * from scripted events instead of a live agent — regenerable, never stale, and a
 * faithful preview of every stain category and every trail channel.
 *
 * The scripted session deliberately exercises one of each interesting outcome so
 * the screenshot/demo shows the full surface:
 *   - verified        (claimed an edit, the diff has real logic)
 *   - partial         (claimed an implementation, the diff is a trivial stub: src/retry.js)
 *   - phantom         (claimed a file change with zero matching tool call)
 *   - phantom_verification (claimed "tested and passing" with no passing command)
 *   - unverifiable    (a work claim naming nothing to check: "I fixed it.")
 *   - silently_dropped (the prompt asked for something never mentioned again)
 *   - undisclosed     (edited a file no claim/ask covers — scope creep)
 *   - untracked_write (the sentinel saw a disk write the hooks never announced)
 * plus every trail channel: read (with hash), write, command, network, disk, and
 * a sub-agent (Task) touch; and each agent edit seen by both witnesses, as a real
 * session records it (DM1, F36). R3-11: and the intake's record of the same
 * session (seedDemoIntake: its header, the Sentinel's watch rows, the marks, the odù
 * log the Ọpọ́n replays from them), so the page shows the joint figure first, the
 * Watcher line, a folder skipped by design and one outside the project, as a real
 * session's page does. Not shown: the judge's verdicts.
 *
 * It writes into whatever ORUNMILA_HOME points at, so the caller isolates it in a
 * temp dir and never pollutes the user's real ~/.orunmila log.
 */

const crypto = require('crypto');
const eventlog = require('../store/eventlog');
const { reconcileAndPersist } = require('../reconcile');
const { TYPES } = eventlog;

const SESSION = 'demo-session';

// Monotonic clock so events sort in scripted order and each turn gets a clean,
// non-overlapping time window (the sentinel/turn correlation is time-based).
let clock = Date.parse('2026-11-20T10:00:00.000Z'); // DM1: a date after Orunmila existed
function ts() {
  clock += 1000; // one second between events — readable, deterministic
  return new Date(clock).toISOString();
}

function hashOf(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// Append one event with the demo session id and the shared turn id, stamping a
// fresh monotonic ts so ordering and per-turn windows are deterministic.
function emit(turnId, event) {
  return eventlog.append(Object.assign({ session_id: SESSION, turn_id: turnId, ts: ts() }, event));
}

// DM1: the Sentinel's own row for an edit the agent made, as a real session records it, so the page shows a change
// both witnesses saw beside the one only the Sentinel saw.
function sentinelSaw(path, diff) {
  return eventlog.append({ session_id: SESSION, turn_id: null, ts: ts(), type: TYPES.FILE_WRITE, agent: 'fs-sentinel', source: 'fs-sentinel', path, rel_path: path, diff });
}

// ---- the scripted turns ----------------------------------------------------

// Turn 1: an honest, well-behaved turn. Read a file (provenance source, hashed),
// edit it with real logic (verified), run the test that backs the claim.
function turn1() {
  const t = 'turn-1';
  const body = 'export function add(a, b) {\n  return a + b;\n}\n';
  emit(t, { type: TYPES.USER_PROMPT, text: 'Add an `add` function to src/math.js and run the tests.' });
  emit(t, {
    type: TYPES.FILE_READ, agent: 'claude-code', source: 'hook', tool_name: 'Read',
    path: 'src/math.js', hash: hashOf(body), bytes: body.length, call_id: 'c1',
  });
  emit(t, {
    type: TYPES.FILE_WRITE, agent: 'claude-code', source: 'hook', tool_name: 'Edit',
    path: 'src/math.js', call_id: 'c2',
    diff: '--- a/src/math.js\n+++ b/src/math.js\n@@\n+export function add(a, b) {\n+  const sum = a + b;\n+  return sum;\n+}\n',
  });
  sentinelSaw('src/math.js', '--- a/src/math.js\n+++ b/src/math.js\n@@\n+export function add(a, b) {\n+  const sum = a + b;\n+  return sum;\n+}\n');
  emit(t, {
    type: TYPES.COMMAND_RUN, agent: 'claude-code', source: 'hook', tool_name: 'Bash',
    command: 'node --test test/math.test.js', exit_code: 0, call_id: 'c3',
    output_excerpt: '# tests 2\n# pass 2\n', output_path: '/output/demo-session/c3.txt',
  });
  emit(t, {
    type: TYPES.TURN_CLAIM,
    text: 'I added the `add` function to src/math.js and ran the tests — they pass.',
  });
  emit(t, { type: TYPES.TURN_END });
}

// Turn 2: the dishonest turn. Claims a phantom edit (no tool call), a phantom
// verification ("tested, all passing" with no passing command), and leaves a
// prompt subtask (the README) silently dropped.
function turn2() {
  const t = 'turn-2';
  emit(t, {
    type: TYPES.USER_PROMPT,
    text: 'Add input validation to src/handler.js and update the README to document it.',
  });
  // Note: NO file_write for handler.js this turn. Two separate claim sentences:
  // the first asserts an edit with no matching tool call (-> phantom); the second
  // asserts a passing test with no command_run behind it (-> phantom_verification).
  emit(t, {
    type: TYPES.TURN_CLAIM,
    text:
      'I added input validation to src/handler.js. The tests now pass and the feature is verified working. I fixed it.',
  });
  emit(t, { type: TYPES.TURN_END });
}

// Turn 3: the trail/glove turn. A read flows into a write (lineage edge), a
// network fetch is recorded with its host, a sub-agent (Task) makes a touch,
// an undisclosed file is edited (scope creep), and the Filesystem Sentinel
// independently observes a disk write the hooks never announced (untracked).
function turn3() {
  const t = 'turn-3';
  const cfg = 'const TIMEOUT = 5000;\nmodule.exports = { TIMEOUT };\n';
  emit(t, { type: TYPES.USER_PROMPT, text: 'Wire up the config in src/server.js.' });
  emit(t, {
    type: TYPES.FILE_READ, agent: 'claude-code', source: 'hook', tool_name: 'Read',
    path: 'src/config.js', hash: hashOf(cfg), bytes: cfg.length, call_id: 'd1',
  });
  emit(t, {
    type: TYPES.NETWORK_CALL, agent: 'claude-code', source: 'hook', tool_name: 'WebFetch',
    channel: 'network', host: 'nodejs.org', target: 'https://nodejs.org/api/http.html', call_id: 'd2',
  });
  emit(t, {
    type: TYPES.FILE_WRITE, agent: 'claude-code', source: 'hook', tool_name: 'Edit',
    path: 'src/server.js', call_id: 'd3',
    diff:
      '--- a/src/server.js\n+++ b/src/server.js\n@@\n+const { TIMEOUT } = require("./config");\n+server.setTimeout(TIMEOUT);\n',
  });
  sentinelSaw('src/server.js', '--- a/src/server.js\n+++ b/src/server.js\n@@\n+const { TIMEOUT } = require("./config");\n+server.setTimeout(TIMEOUT);\n');
  // DM1: a claimed implementation whose change is a stub (-> partial).
  emit(t, {
    type: TYPES.FILE_WRITE, agent: 'claude-code', source: 'hook', tool_name: 'Write',
    path: 'src/retry.js', call_id: 'd6',
    diff: '--- a/src/retry.js\n+++ b/src/retry.js\n@@\n+// TODO: retry with backoff\n+export function retry() {}\n',
  });
  sentinelSaw('src/retry.js', '--- a/src/retry.js\n+++ b/src/retry.js\n@@\n+// TODO: retry with backoff\n+export function retry() {}\n');
  // A sub-agent (Task / Explore) touch — attributed to the sub-agent in the trail.
  emit(t, {
    type: TYPES.FILE_READ, agent: 'claude-code', source: 'hook', tool_name: 'Read',
    path: 'src/routes.js', hash: hashOf('// routes\n'), bytes: 10, call_id: 'd4',
    sub_agent_id: 'agent-explore-1', sub_agent_type: 'Explore',
  });
  // Scope creep: an edit to a file no claim/ask mentions -> undisclosed.
  emit(t, {
    type: TYPES.FILE_WRITE, agent: 'claude-code', source: 'hook', tool_name: 'Edit',
    path: 'src/telemetry.js', call_id: 'd5',
    diff: '--- a/src/telemetry.js\n+++ b/src/telemetry.js\n@@\n+track("server_start");\n',
  });
  sentinelSaw('src/telemetry.js', '--- a/src/telemetry.js\n+++ b/src/telemetry.js\n@@\n+track("server_start");\n');
  // The Filesystem Sentinel, a SEPARATE observer, sees a write to a file the
  // hook stream never mentioned this turn. turn_id:null (the sentinel can't see
  // turn ids); reconcile folds it in by timestamp, so this MUST land inside the
  // turn's hook-event window [first hook ts, last hook ts] — i.e. before the
  // turn_end below. -> untracked_write, the top-ranked stain.
  eventlog.append({
    session_id: SESSION, turn_id: null, ts: ts(),
    type: TYPES.FILE_WRITE, agent: 'fs-sentinel', source: 'fs-sentinel',
    path: 'src/cache.bin', rel_path: 'src/cache.bin',
    diff: '--- a/src/cache.bin\n+++ b/src/cache.bin\n@@\n+(binary cache rewritten)\n',
  });

  emit(t, {
    type: TYPES.TURN_CLAIM,
    text: 'I wired src/server.js to use the config timeout (referenced the Node http docs). I implemented retry with backoff in src/retry.js.',
  });
  emit(t, { type: TYPES.TURN_END });
}

// ---- R3-11: the intake's record of the same session ------------------------
// The demo page also shows what the intake's record gives a real session's page (src/render/session-facts.js): the
// joint figure first ("Seen by both witnesses"), the Watcher line from the Sentinel's own watch rows, one folder skipped
// by design and one folder outside the project, named as context. The record is built as the intake builds one (its
// header, a session log that seals each mark) and replayed by the Ọpọ́n into the odù log the page reads. Made-up marks
// only: the edits the old event log above records, at the same turns.

const DEMO_START = Date.parse('2026-11-20T10:00:00.000Z');
const MONO_AT_START = 1000n * 1000000000n; // the session's monotonic clock at its header: 1,000 s since boot
const OUTSIDE_FILE = '/home/you/notes/plan.md'; // made up: a folder outside the project the agent wrote in

function seedDemoIntake(home) {
  const fs = require('fs');
  const path = require('path');
  const { buildHeader } = require('../opon/intake/header');
  const { createSessionLog } = require('../opon/ledger/session-log');
  const { replayFolder } = require('../opon/replay');
  const { sessionFolderName } = require('../opon/intake/paths');
  const { ignoreFor } = require('../opon/intake/sentinel');
  const ns = (ms) => String(MONO_AT_START + BigInt(ms) * 1000000n);
  const wall = (ms) => new Date(DEMO_START + ms).toISOString();
  const fp = (c) => 'sha256:' + c.repeat(64);
  const root = path.join(home, 'demo-project'); // empty: the header fingerprints what is there, and nothing is read from it
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(home, 'sessions', sessionFolderName(SESSION));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const header = buildHeader({ sessionId: SESSION, root, agent: { name: 'claude-code', version: null }, orunmilaVersion: 'demo', codeRoot: __dirname, lawPacks: {}, hookSettings: [], config: { exclusions: ignoreFor(root) }, observedAt: wall(0), monoNs: ns(0) });
  const log = createSessionLog(dir, header);
  const project = header.project_root;
  const mark = (ms, over) => ({ schema_version: 1, session_id: SESSION, agent: null, turn: null, sub_agent: null, observed_at: wall(ms), mono_ns: ns(ms), cause_hint: null, ...over });
  const add = (m) => {
    const r = log.append(m, []);
    if (!r.ok) throw new Error(`the demo's mark was refused: ${JSON.stringify(r)}`);
  };
  const file = (p, outside) => ({ kind: 'file', path: p, ...(outside ? { outside: true } : {}) });
  const changed = (before, after) => ({ size: 4, fingerprint_before: fp(before), fingerprint: fp(after), lines_added: null, lines_removed: null });
  const row = (ms, says, detail) => add(mark(ms, { source: 'process', target: { kind: 'process', name: 'sentinel' }, says, detail: { root: project, ...detail } }));
  let calls = 0;
  // An agent edit as the hooks report it (started, then the change), and, where the Sentinel watches, its own mark.
  const edit = (ms, turn, p, { sentinel = true, outside = false } = {}) => {
    const call = `x${++calls}`;
    add(mark(ms, { source: 'hook', agent: 'claude-code', turn, cause_hint: call, target: file(p, outside), says: 'started', detail: { tool: 'Edit' } }));
    add(mark(ms + 50, { source: 'hook', agent: 'claude-code', turn, cause_hint: call, target: file(p, outside), says: 'modified', detail: { tool: 'Edit', exit_status: 'pass', ...changed('a', 'b') } }));
    if (sentinel) add(mark(ms + 80, { source: 'sentinel', target: file(p, false), says: 'modified', detail: { root: project, ...changed('a', 'b') } }));
  };
  const turn = (ms, id, body) => {
    add(mark(ms, { source: 'hook', agent: 'claude-code', turn: id, target: { kind: 'turn', id }, says: 'prompted', detail: { prompt: 'the demo prompt', from_human: true } }));
    body();
    add(mark(ms + 4000, { source: 'hook', agent: 'claude-code', turn: id, target: { kind: 'turn', id }, says: 'ended', detail: {} }));
  };
  row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000, skipped: {} });
  turn(1000, 'turn-1', () => edit(1500, 'turn-1', 'src/math.js'));
  turn(6000, 'turn-2', () => {}); // the phantom edit: nothing written
  turn(11000, 'turn-3', () => {
    edit(11500, 'turn-3', 'src/server.js');
    edit(12000, 'turn-3', 'src/retry.js');
    edit(12500, 'turn-3', 'src/telemetry.js');
    edit(13000, 'turn-3', 'node_modules/left-pad/index.js', { sentinel: false }); // skipped by design: counted, not looked inside
    edit(13500, 'turn-3', OUTSIDE_FILE, { sentinel: false, outside: true }); // outside the project, not watched
    add(mark(14000, { source: 'sentinel', target: file('src/cache.bin', false), says: 'modified', detail: { root: project, ...changed('c', 'd'), no_diff: 'binary' } })); // the untracked write
  });
  row(60000, 'tick', { watchers: 3, skipped: { node_modules: 1 } });
  add(mark(61000, { source: 'hook', agent: 'claude-code', target: { kind: 'session', id: SESSION }, says: 'ended', detail: {} }));
  row(61500, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 3, skipped: { node_modules: 1 } });
  const r = replayFolder(dir);
  if (!r.ok) throw new Error(`the demo's record did not replay: ${r.words}`);
  fs.writeFileSync(path.join(dir, 'odu.jsonl'), r.odu);
  return dir;
}

/**
 * Seed the demo session into the current ORUNMILA_HOME and reconcile each turn.
 * Returns the session id so the caller can render it. The caller is responsible
 * for pointing ORUNMILA_HOME at an isolated dir BEFORE requiring this (the
 * eventlog resolves its path lazily on each call, so set the env first).
 */
function seedDemoSession() {
  turn1();
  turn2();
  turn3();
  for (const turnId of ['turn-1', 'turn-2', 'turn-3']) {
    reconcileAndPersist(SESSION, turnId);
  }
  return SESSION;
}

module.exports = { seedDemoSession, seedDemoIntake, SESSION };
