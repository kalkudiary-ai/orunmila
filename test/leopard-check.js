// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

require('./helpers').buildMachineOnly('leopard-check', 'scripts/leopard-check.js, the Leopard checker'); // W3g (LD342)

/**
 * test/leopard-check.js — scripts/leopard-check.js, the Leopard protocol's
 * checker (rules doc, overrides block, "The checker").
 *
 * Every case builds a throwaway git repo with commits at fixed times and a
 * synthetic event log (no real session data), then runs the checker on it.
 */

const { assert, fs, path, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { execFileSync } = require('child_process');

const T0 = 1700000000; // seconds; every time below is an offset from it
const SID = 'sess-leopard-test';
const iso = (off) => new Date((T0 + off) * 1000).toISOString();

function git(repo, args, env = {}) {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

/** A repo with one base commit at T0 - 100 (outside every session window). */
function makeRepo() {
  const repo = fs.realpathSync(tmpDir());
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README'), 'base\n');
  git(repo, ['add', 'README']);
  const d = `@${T0 - 100} +0000`;
  git(repo, ['commit', '-q', '-m', 'base'], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
  return repo;
}

/** Write files, commit them at T0 + off with the given message. */
function commit(repo, off, files, message) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), `${f} ${off}\n`);
  }
  git(repo, ['add', ...files]);
  const d = `@${T0 + off} +0000`;
  git(repo, ['commit', '-q', '-m', message], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
  return git(repo, ['rev-parse', 'HEAD']).trim();
}

const SLICE_MSG = 'feat: a thing\n\nSlice: L9\nTest: node test/a.js\n';

// Event builders: the shapes the Glove (source "hook") and the Sentinel
// (source "fs-sentinel", no session_id) write to events.jsonl.
const cmd = (off, command, failed, extra = {}) => ({
  ts: iso(off),
  type: 'command_run',
  source: 'hook',
  session_id: SID,
  agent: 'claude-code',
  turn_id: 't1',
  call_id: `c${off}`,
  command,
  exit_code: failed ? 1 : null,
  failed,
  stdout_excerpt: '',
  ...extra,
});
const gloveWrite = (repo, off, rel, extra = {}) => ({
  ts: iso(off),
  type: 'file_write',
  source: 'hook',
  session_id: SID,
  agent: 'claude-code',
  turn_id: 't1',
  call_id: `w${off}`,
  path: path.join(repo, rel),
  diff: '',
  failed: false,
  ...extra,
});
const sentinelWrite = (repo, off, rel) => ({
  ts: iso(off),
  type: 'file_write',
  source: 'fs-sentinel',
  session_id: null,
  agent: null,
  turn_id: null,
  path: path.join(repo, rel),
  rel_path: rel,
  change_kind: 'modify',
  diff: '',
  failed: false,
});
const prompt = (off) => ({ ts: iso(off), type: 'user_prompt', session_id: SID, agent: 'claude-code', turn_id: 't1', text: 'go' });

const GATES = ['npm test', 'npm run lint', 'npm run accuracy:gate', 'npm run coverage', 'node scripts/hook-reach.js --check'];
const gateRows = (off) => GATES.map((g, i) => cmd(off + i, `${g} > /tmp/gate-${i}.txt 2>&1`, false));

/** The textbook slice: red at 20, writes at 30 (test) and 40 (src), green at 50, gates 60-64, commit at 70. */
function goodSlice(repo) {
  const rows = [
    prompt(0),
    gloveWrite(repo, 10, 'test/a.js'),
    cmd(20, 'node test/a.js > /tmp/red.txt 2>&1', true),
    gloveWrite(repo, 40, 'src/a.js'),
    sentinelWrite(repo, 41, 'src/a.js'),
    cmd(50, 'node test/a.js > /tmp/green.txt 2>&1', false),
    ...gateRows(60),
    cmd(71, 'git commit -F /tmp/msg', false),
  ];
  const sha = commit(repo, 70, ['test/a.js', 'src/a.js'], SLICE_MSG);
  return { rows, sha };
}

function check(repo, rows, args = []) {
  const log = path.join(repo, '..', `${path.basename(repo)}-events.jsonl`);
  fs.writeFileSync(log, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  // R3-10: a claude folder that does not exist, unless the case names one, so no case reads this machine's transcripts.
  const res = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo, '--json', '--claude-dir', path.join(repo, '..', `${path.basename(repo)}-no-claude`), ...args] });
  fs.rmSync(log, { force: true });
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {}
  return { ...res, json };
}

function only(json) {
  assert.ok(json, 'checker printed no JSON');
  assert.strictEqual(json.commits.length, 1, `expected one Slice commit, got ${json.commits.length}`);
  return json.commits[0];
}

function withRepo(fn) {
  return () => {
    const repo = makeRepo();
    try {
      fn(repo);
    } finally {
      rmrf(repo);
    }
  };
}

it(
  'a textbook slice: red before the first non-test write, green after the last write, every gate alone and passing',
  withRepo((repo) => {
    const { rows, sha } = goodSlice(repo);
    const r = check(repo, rows);
    assert.strictEqual(r.status, 0, r.stderr);
    const c = only(r.json);
    assert.strictEqual(c.sha, sha);
    assert.strictEqual(c.slice, 'L9');
    assert.strictEqual(c.test, 'node test/a.js');
    assert.strictEqual(c.red.status, 'yes', JSON.stringify(c.red));
    assert.strictEqual(c.green.status, 'yes', JSON.stringify(c.green));
    for (const g of c.gates) assert.strictEqual(g.status, 'yes', JSON.stringify(g));
    assert.strictEqual(c.shown, true);
    const gated = check(repo, rows, ['--gate']);
    assert.strictEqual(gated.status, 0, gated.stdout);
  }),
);

it(
  'no failing run before the first non-test write: red is "no", and --gate exits 1',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const noRed = rows.filter((e) => e.call_id !== 'c20');
    const c = only(check(repo, noRed).json);
    assert.strictEqual(c.red.status, 'no run');
    assert.strictEqual(c.shown, false);
    assert.strictEqual(check(repo, noRed, ['--gate']).status, 1);
    // A run that passed before the change is not a red run either.
    const passedRed = rows.map((e) => (e.call_id === 'c20' ? { ...e, failed: false, exit_code: null } : e));
    assert.strictEqual(only(check(repo, passedRed).json).red.status, 'no failing run');
  }),
);

it(
  'a red run made after the first non-test write does not count',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const late = rows.map((e) => (e.call_id === 'c20' ? { ...e, ts: iso(45) } : e));
    assert.strictEqual(only(check(repo, late).json).red.status, 'no run');
  }),
);

it(
  'a masked run ("; echo $?") or a piped run is not alone, so it is not evidence',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const masked = rows.map((e) => (e.call_id === 'c50' ? { ...e, command: 'node test/a.js > /tmp/g.txt; echo $?' } : e));
    assert.strictEqual(only(check(repo, masked).json).green.status, 'not alone');
    const piped = rows.map((e) => (e.call_id === 'c60' ? { ...e, command: 'npm test | tail -5' } : e));
    const g = only(check(repo, piped).json).gates.find((x) => x.gate === 'npm test');
    assert.strictEqual(g.status, 'not alone');
  }),
);

it(
  'a leading cd into the repo is alone; a cd anywhere else is another tree and does not count',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const here = rows.map((e) => (e.call_id === 'c61' ? { ...e, command: `cd ${repo} && npm run lint > /tmp/l.txt` } : e));
    assert.strictEqual(only(check(repo, here).json).gates.find((x) => x.gate === 'npm run lint').status, 'yes');
    const there = rows.map((e) => (e.call_id === 'c61' ? { ...e, command: 'cd /tmp/extract && npm run lint > /tmp/l.txt' } : e));
    assert.strictEqual(only(check(repo, there).json).gates.find((x) => x.gate === 'npm run lint').status, 'not run');
  }),
);

it(
  'a gate that failed, or never ran after the last write, is named',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const failed = rows.map((e) => (e.call_id === 'c62' ? { ...e, failed: true, exit_code: 1 } : e));
    assert.strictEqual(only(check(repo, failed).json).gates.find((x) => x.gate === 'npm run accuracy:gate').status, 'failed');
    const early = rows.map((e) => (e.call_id === 'c63' ? { ...e, ts: iso(35) } : e));
    const c = only(check(repo, early).json);
    assert.strictEqual(c.gates.find((x) => x.gate === 'npm run coverage').status, 'not run');
    assert.strictEqual(c.shown, false);
  }),
);

it(
  'a write seen only by the Sentinel after the green run moves the last write, so green is "no run"',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const later = [...rows, sentinelWrite(repo, 55, 'src/a.js')];
    const c = only(check(repo, later).json);
    assert.strictEqual(c.writes.last.source, 'fs-sentinel');
    assert.strictEqual(c.green.status, 'no run');
  }),
);

it(
  'a slice that writes only under test/ has no red check to make: "n/a", and it does not fail the gate on that alone',
  withRepo((repo) => {
    const rows = [prompt(0), gloveWrite(repo, 10, 'test/a.js'), cmd(50, 'node test/a.js', false), ...gateRows(60), cmd(71, 'git commit -F /tmp/msg', false)];
    commit(repo, 70, ['test/a.js'], SLICE_MSG);
    const r = check(repo, rows);
    const c = only(r.json);
    assert.strictEqual(c.red.status, 'n/a');
    assert.strictEqual(c.shown, true);
    assert.strictEqual(check(repo, rows, ['--gate']).status, 0);
  }),
);

it(
  "a sub-agent's runs and writes are not the slice author's evidence",
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const sub = { sub_agent_id: 'a1', sub_agent_type: 'general-purpose' };
    const byVerifier = rows.map((e) => (e.call_id === 'c50' ? { ...e, ...sub } : e));
    assert.strictEqual(only(check(repo, byVerifier).json).green.status, 'no run');
  }),
);

// G6 (LD416): O's practice has sub-agents do the fixing (the SEC slices), so the session's own rows show none of the
// work: leopard-check-parent.txt read 8 Slice commits, 0 shown, every gate "not run". With --include-sub-agents the
// sub-agents' rows are judged as the session's own, and the output says so; without it the checker is as before.
it(
  "G6 (LD416): with --include-sub-agents a sub-agent's runs and writes count as the session's own and the output says so; without it, as before",
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const sub = { sub_agent_id: 'a1', sub_agent_type: 'general-purpose' };
    // Every run but the red one was a sub-agent's: the green run, the five gates and the commit run.
    const byFixer = rows.map((e) => (e.type === 'command_run' && e.call_id !== 'c20' ? { ...e, ...sub } : e));
    const off = check(repo, byFixer);
    const c0 = only(off.json);
    assert.strictEqual(c0.green.status, 'no run', 'without the flag, as before');
    assert.ok(c0.gates.every((g) => g.status === 'not run'), JSON.stringify(c0.gates));
    assert.strictEqual(off.json.sub_agents, undefined, 'the default output carries no new field');
    assert.strictEqual(check(repo, byFixer, ['--gate']).status, 1);
    const on = check(repo, byFixer, ['--include-sub-agents']);
    assert.strictEqual(on.status, 0, on.stderr);
    const c1 = only(on.json);
    assert.strictEqual(c1.green.status, 'yes', JSON.stringify(c1.green));
    assert.ok(c1.gates.every((g) => g.status === 'yes'), JSON.stringify(c1.gates));
    assert.strictEqual(c1.shown, true);
    assert.deepStrictEqual(on.json.sub_agents, { included: true, rows: 7, agents: 1 });
    assert.strictEqual(check(repo, byFixer, ['--gate', '--include-sub-agents']).status, 0);
    // The text report says so, under the limits line.
    const log = path.join(repo, '..', `${path.basename(repo)}-sub.jsonl`);
    fs.writeFileSync(log, byFixer.map((x) => JSON.stringify(x)).join('\n') + '\n');
    const t = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo, '--include-sub-agents'] });
    const t0 = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo] });
    fs.rmSync(log, { force: true });
    const said = "Sub-agent rows: included (--include-sub-agents): 7 row(s) from 1 sub-agent(s) count as the session's own runs and writes.";
    assert.ok(t.stdout.split('\n').includes(said), t.stdout);
    assert.ok(!t0.stdout.includes('Sub-agent rows'), 'without the flag the text is as before');
    // --pending too: the staged slice's green run was the sub-agent's (a fresh repo: no Slice commit yet).
    const repo2 = makeRepo();
    try {
      stage(repo2, ['test/a.js', 'src/a.js']);
      const pend = pendingRows(repo2).map((e) => (e.type === 'command_run' && e.call_id !== 'c20' ? { ...e, ...sub } : e));
      assert.strictEqual(check(repo2, pend, PENDING).status, 1, 'without the flag the pending slice is not shown');
      const p = check(repo2, pend, [...PENDING, '--include-sub-agents']);
      assert.strictEqual(p.status, 0, p.stdout);
      assert.deepStrictEqual(p.json.sub_agents, { included: true, rows: 6, agents: 1 });
    } finally {
      rmrf(repo2);
    }
  }),
);

it(
  'a commit with a Slice: line but no Test: line is reported, never passed',
  withRepo((repo) => {
    const rows = [prompt(0), gloveWrite(repo, 40, 'src/a.js'), ...gateRows(60), cmd(71, 'git commit -F /tmp/msg', false)];
    commit(repo, 70, ['src/a.js'], 'feat: x\n\nSlice: L9\n');
    const c = only(check(repo, rows).json);
    assert.strictEqual(c.test, null);
    assert.strictEqual(c.shown, false);
  }),
);

it(
  'commits outside the session span, and commits with no Slice: line, are not listed',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    commit(repo, 9000, ['src/b.js'], SLICE_MSG); // after the session's last record
    commit(repo, 72, ['src/c.js'], 'chore: no trailer\n');
    const r = check(repo, rows);
    assert.strictEqual(r.json.commits.length, 1);
  }),
);

it(
  'two slices: the second slice\'s window starts at the first slice\'s commit',
  withRepo((repo) => {
    const first = goodSlice(repo);
    const second = [
      gloveWrite(repo, 110, 'test/b.js'),
      cmd(120, 'node test/b.js', true),
      gloveWrite(repo, 130, 'src/b.js'),
      cmd(140, 'node test/b.js', false),
      ...gateRows(150),
      cmd(161, 'git commit -F /tmp/msg2', false),
    ];
    commit(repo, 160, ['test/b.js', 'src/b.js'], 'feat: b\n\nSlice: L10\nTest: node test/b.js\n');
    const r = check(repo, [...first.rows, ...second]);
    assert.strictEqual(r.json.commits.length, 2);
    for (const c of r.json.commits) assert.strictEqual(c.shown, true, JSON.stringify(c));
    // The first slice's gates (60-64) are not the second slice's.
    const noGates = [...first.rows, ...second.filter((e) => !(e.call_id >= 'c150' && e.call_id <= 'c154'))];
    const c2 = check(repo, noGates).json.commits.find((c) => c.slice === 'L10');
    assert.ok(c2.gates.every((g) => g.status === 'not run'), JSON.stringify(c2.gates));
  }),
);

it(
  'no Slice commit in the session: the report says so, exit 0; with --gate, exit 1 (a gate over nothing is not a pass)',
  withRepo((repo) => {
    const rows = [prompt(0), cmd(5, 'ls', false)];
    const r = check(repo, rows);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.json.commits.length, 0);
    assert.strictEqual(check(repo, rows, ['--gate']).status, 1);
  }),
);

it(
  'an unknown session is an error (exit 2), not an empty pass',
  withRepo((repo) => {
    const rows = [{ ...prompt(0), session_id: 'someone-else' }];
    const r = check(repo, rows);
    assert.strictEqual(r.status, 2);
  }),
);

it(
  'the text report states the limits of the record (NF22, NF66) and the verdict per commit',
  withRepo((repo) => {
    const { rows } = goodSlice(repo);
    const log = path.join(repo, '..', `${path.basename(repo)}-text.jsonl`);
    fs.writeFileSync(log, rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
    const r = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo] });
    fs.rmSync(log, { force: true });
    assert.strictEqual(r.status, 0, r.stderr);
    const lines = r.stdout.split('\n');
    assert.ok(lines.some((l) => l.startsWith('Limits:') && l.includes('NF22') && l.includes('NF66')), r.stdout);
    assert.ok(lines.some((l) => l.trim() === 'verdict: shown'), r.stdout);
  }),
);

// --- --pending: the slice before its commit (O, 2026-11-16) --------------------

/** Write and stage files without committing them. */
function stage(repo, files) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), `${f} staged\n`);
  }
  git(repo, ['add', ...files]);
}

/** The textbook slice's records, with no commit yet (its git commit row dropped). */
const pendingRows = (repo) => goodSliceRows(repo).filter((e) => e.call_id !== 'c71');
function goodSliceRows(repo) {
  return [
    prompt(0),
    gloveWrite(repo, 10, 'test/a.js'),
    cmd(20, 'node test/a.js > /tmp/red.txt 2>&1', true),
    gloveWrite(repo, 40, 'src/a.js'),
    sentinelWrite(repo, 41, 'src/a.js'),
    cmd(50, 'node test/a.js > /tmp/green.txt 2>&1', false),
    ...gateRows(60),
    cmd(71, 'git commit -F /tmp/msg', false),
  ];
}
const PENDING = ['--pending', '--test', 'node test/a.js'];

it(
  '--pending: a staged slice with red, green and every gate is shown, exit 0',
  withRepo((repo) => {
    stage(repo, ['test/a.js', 'src/a.js']);
    const r = check(repo, pendingRows(repo), PENDING);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.json && r.json.pending, r.stdout);
    const p = r.json.pending;
    assert.deepStrictEqual(p.files, ['src/a.js', 'test/a.js']);
    assert.strictEqual(p.red.status, 'yes', JSON.stringify(p.red));
    assert.strictEqual(p.green.status, 'yes', JSON.stringify(p.green));
    assert.strictEqual(p.shown, true);
  }),
);

it(
  '--pending: no failing run before the first non-test write, exit 1',
  withRepo((repo) => {
    stage(repo, ['test/a.js', 'src/a.js']);
    const r = check(repo, pendingRows(repo).filter((e) => e.call_id !== 'c20'), PENDING);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.strictEqual(r.json.pending.red.status, 'no run');
    assert.strictEqual(r.json.pending.shown, false);
  }),
);

it(
  '--pending: nothing staged is not a pass, exit 1',
  withRepo((repo) => {
    const r = check(repo, pendingRows(repo), PENDING);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.strictEqual(r.json.pending.status, 'nothing staged');
  }),
);

it(
  '--pending without --test is a usage error, exit 2',
  withRepo((repo) => {
    stage(repo, ['src/a.js']);
    assert.strictEqual(check(repo, pendingRows(repo), ['--pending']).status, 2);
  }),
);

it(
  "--pending: the window starts at the session's last Slice commit, so the earlier slice's gates do not count",
  withRepo((repo) => {
    const first = goodSlice(repo);
    stage(repo, ['test/b.js', 'src/b.js']);
    const second = [gloveWrite(repo, 110, 'test/b.js'), cmd(120, 'node test/b.js', true), gloveWrite(repo, 130, 'src/b.js'), cmd(140, 'node test/b.js', false)];
    const r = check(repo, [...first.rows, ...second], ['--pending', '--test', 'node test/b.js']);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok(r.json.pending.gates.every((g) => g.status === 'not run'), JSON.stringify(r.json.pending.gates));
    const withGates = check(repo, [...first.rows, ...second, ...gateRows(150)], ['--pending', '--test', 'node test/b.js']);
    assert.strictEqual(withGates.status, 0, withGates.stdout);
  }),
);

it(
  "--pending: an earlier slice's red run of the same Test: does not count for a slice that re-touches its files",
  withRepo((repo) => {
    const first = goodSlice(repo); // red at 20, writes 10 and 40, committed at 70
    stage(repo, ['test/a.js', 'src/a.js']);
    const again = [gloveWrite(repo, 110, 'test/a.js'), gloveWrite(repo, 130, 'src/a.js'), cmd(140, 'node test/a.js', false), ...gateRows(150)];
    const r = check(repo, [...first.rows, ...again], PENDING);
    assert.strictEqual(r.json.pending.red.status, 'no run', JSON.stringify(r.json.pending.red));
    assert.strictEqual(r.status, 1, r.stdout);
  }),
);

// --- LD135: another session's Slice commit that shares no file is no boundary ---

/** Slice b's records: test write 110, red 120, src write 130, green 140, gates 150-154. */
const sliceB = (repo) => [prompt(0), gloveWrite(repo, 110, 'test/b.js'), cmd(120, 'node test/b.js', true), gloveWrite(repo, 130, 'src/b.js'), cmd(140, 'node test/b.js', false), ...gateRows(150)];
const PEER_MSG = 'feat: peer\n\nSlice: P1\nTest: node test/z.js\n';

it(
  '--pending (LD135): a Slice commit that shares no file with the staged slice, landing after its writes, does not reset its window',
  withRepo((repo) => {
    commit(repo, 145, ['src/z.js'], PEER_MSG); // another session's slice, after b's writes
    stage(repo, ['test/b.js', 'src/b.js']);
    const r = check(repo, sliceB(repo), ['--pending', '--test', 'node test/b.js']);
    assert.strictEqual(r.status, 0, r.stdout);
    assert.strictEqual(r.json.pending.writes.count, 2, JSON.stringify(r.json.pending.writes));
    assert.strictEqual(r.json.pending.shown, true);
  }),
);

it(
  'report (LD135): a commit sharing no file between a slice\'s writes and its commit is no boundary; one sharing a file still is',
  withRepo((repo) => {
    commit(repo, 135, ['src/z.js'], PEER_MSG);
    commit(repo, 160, ['test/b.js', 'src/b.js'], 'feat: b\n\nSlice: L10\nTest: node test/b.js\n');
    const mine = check(repo, [...sliceB(repo), cmd(161, 'git commit -F /tmp/m', false)]).json.commits.find((c) => c.slice === 'L10');
    assert.strictEqual(mine.shown, true, JSON.stringify(mine));
    // A commit at 135 that touches src/b.js takes the earlier writes and the red run with it.
    const repo2 = makeRepo();
    try {
      commit(repo2, 135, ['src/b.js'], PEER_MSG);
      commit(repo2, 160, ['test/b.js', 'src/b.js'], 'feat: b\n\nSlice: L10\nTest: node test/b.js\n');
      const again = check(repo2, [...sliceB(repo2), cmd(161, 'git commit -F /tmp/m', false)]).json.commits.find((c) => c.slice === 'L10');
      assert.strictEqual(again.shown, false, JSON.stringify(again));
    } finally {
      rmrf(repo2);
    }
  }),
);

// --- LC2 (LD137): only this session's Slice commits are judged ----------------

const PEER = 'sess-peer';
const peerRow = (row) => ({ ...row, session_id: PEER });

it(
  "report (LC2): another session's Slice commit in the span is listed as theirs and never judged on this session's runs; --gate judges only this session's",
  withRepo((repo) => {
    const own = goodSlice(repo); // red 20, writes 10/40, green 50, gates 60-64, commit 70 (run at 71)
    // The peer's slice: a shell write seen only by the Sentinel (no session), the same Test: line
    // as ours, and its own commit run. Old behaviour: judged on our red, green and gates, and shown.
    const peerSha = commit(repo, 100, ['src/z.js'], 'feat: peer\n\nSlice: P1\nTest: node test/a.js\n');
    const rows = [
      ...own.rows,
      peerRow(prompt(1)),
      sentinelWrite(repo, 80, 'src/z.js'),
      cmd(75, 'node test/a.js > /tmp/r2.txt', true),
      cmd(85, 'node test/a.js > /tmp/g2.txt', false),
      ...gateRows(86),
      peerRow(cmd(101, 'git commit -F /tmp/pm', false)),
      prompt(110), // this session goes on, so the peer's commit is inside its span
    ];
    const r = check(repo, rows);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.json.commits.map((c) => c.slice), ['L9'], JSON.stringify(r.json.commits.map((c) => [c.slice, c.shown])));
    assert.deepStrictEqual(r.json.others, [{ sha: peerSha, slice: 'P1', session: PEER }]);
    assert.strictEqual(check(repo, rows, ['--gate']).status, 0, 'the peer commit neither passes nor fails this session');
    // From the peer's side the same log judges P1, and lists L9 as this session's.
    const log = path.join(repo, '..', `${path.basename(repo)}-peer.jsonl`);
    fs.writeFileSync(log, rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
    const pr = run('scripts/leopard-check.js', { args: ['--session', PEER, '--log', log, '--repo', repo, '--json'] });
    fs.rmSync(log, { force: true });
    const pj = JSON.parse(pr.stdout);
    assert.deepStrictEqual(pj.commits.map((c) => c.slice), ['P1']);
    assert.deepStrictEqual(pj.others.map((o) => [o.slice, o.session]), [['L9', SID]]);
  }),
);

it(
  'report (LC2): a Slice commit no recorded run made is listed as not recorded, and --gate exits 1 over that span',
  withRepo((repo) => {
    const own = goodSlice(repo);
    const sha = commit(repo, 100, ['src/z.js'], 'feat: by hand\n\nSlice: H1\nTest: node test/z.js\n');
    own.rows.push(prompt(110)); // inside this session's span
    const r = check(repo, own.rows);
    assert.deepStrictEqual(r.json.commits.map((c) => c.slice), ['L9']);
    assert.deepStrictEqual(r.json.others, [{ sha, slice: 'H1', session: null }]);
    const g = check(repo, own.rows, ['--gate']);
    assert.strictEqual(g.status, 1, 'a Slice commit nobody is recorded making cannot be vouched for');
    const log = path.join(repo, '..', `${path.basename(repo)}-text2.jsonl`);
    fs.writeFileSync(log, own.rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
    const t = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo] });
    fs.rmSync(log, { force: true });
    const tl = t.stdout.split('\n');
    assert.ok(tl.some((l) => l.trim() === `${sha.slice(0, 7)}  Slice: H1  no recorded commit run made it (--gate cannot pass over it)`), t.stdout);
  }),
);

it(
  "report (LC2): a commit run is read through a heredoc message, an env prefix, git -C and a leading cd; a commit run that ended before the commit is not its maker",
  withRepo((repo) => {
    const own = goodSlice(repo);
    for (const command of [
      `cd ${repo} && git commit -q -F - <<'EOF'\nfeat: a thing\n\nSlice: L9\nEOF`,
      'GIT_INDEX_FILE=/tmp/idx git commit -q -m x',
      `git -C ${repo} -c core.hooksPath=/dev/null commit -q -F /tmp/m`,
      'printf x | git commit-tree abc -p def',
      // G6 (LD416): the message written to a file by a heredoc, then the commit on the next line (how 0a19503 was made;
      // the reader used to stop at the heredoc and never read the commit after it).
      "cat > /tmp/m <<'EOF'\nfeat: a thing\n\nSlice: L9\nEOF\ngit commit -q -F /tmp/m > /tmp/out 2>&1 && git show --stat HEAD >> /tmp/out && git status --porcelain --untracked-files=no",
    ]) {
      const rows = own.rows.map((e) => (e.call_id === 'c71' ? { ...e, command } : e));
      const r = check(repo, rows);
      assert.deepStrictEqual(r.json.commits.map((c) => c.slice), ['L9'], `${command}: ${JSON.stringify(r.json.others)}`);
    }
    const before = [...own.rows.map((e) => (e.call_id === 'c71' ? { ...e, ts: iso(69) } : e)), prompt(110)]; // the commit stays in the span
    assert.deepStrictEqual(check(repo, before).json.others.map((o) => o.session), [null]);
  }),
);

// G6 (LD416): the shell reader, for commit detection, skips a heredoc's body (the command's input, not more command line)
// and reads the steps on both sides of it; a herestring's word is dropped; an unterminated heredoc stays "not modelled".
// Without the option a heredoc or herestring is still not modelled, so "alone" (aloneArgv) is unchanged.
it('G6 (LD416): the reader skips a heredoc body and reads the steps after it with skipHeredocs; without the option a heredoc or herestring is still not modelled', () => {
  const { steps, aloneArgv } = require('../scripts/leopard-check');
  const argvs = (st) => st.map((x) => x.argv);
  assert.deepStrictEqual(
    argvs(steps("cat > m <<'EOF'\nSlice: L9\nEOF\ngit commit -q -F m > out 2>&1 && git show --stat HEAD", { skipHeredocs: true })),
    [['cat'], ['git', 'commit', '-q', '-F', 'm'], ['git', 'show', '--stat', 'HEAD']],
  );
  assert.deepStrictEqual(argvs(steps("git commit -F - <<'EOF'\nmsg\nEOF", { skipHeredocs: true })), [['git', 'commit', '-F', '-']]);
  assert.deepStrictEqual(argvs(steps("git commit -F - <<'EOF'\nmsg\nEOF\n", { skipHeredocs: true })), [['git', 'commit', '-F', '-']], 'a trailing newline after the closing line ends nothing');
  assert.deepStrictEqual(argvs(steps('cat <<-EOF > f\n\tbody\n\tEOF\nnpm test', { skipHeredocs: true })), [['cat'], ['npm', 'test']], '<<- allows leading tabs on the closing line; the redirection after the opener is read');
  assert.deepStrictEqual(argvs(steps('cat <<"EOF"\nEOF is not this line\nEOF\nnpm test', { skipHeredocs: true })), [['cat'], ['npm', 'test']], 'only a line that is the delimiter closes it');
  assert.deepStrictEqual(argvs(steps("cat <<< 'x' && npm test", { skipHeredocs: true })), [['cat'], ['npm', 'test']], 'a herestring is input, dropped');
  assert.strictEqual(steps('cat <<EOF\nbody\n', { skipHeredocs: true }), null, 'an unterminated heredoc is not modelled');
  assert.strictEqual(steps('cat <<EOF', { skipHeredocs: true }), null, 'an opener with no body is not modelled');
  assert.strictEqual(steps("cat <<'EOF'\nx\nEOF"), null, 'without the option a heredoc is not modelled, as before');
  assert.strictEqual(steps("cat <<< 'x'"), null, 'nor a herestring');
  assert.strictEqual(aloneArgv("node test/a.js <<'EOF'\nin\nEOF", new Set()).alone, false, 'alone is unchanged: a run with a heredoc is never alone');
});

// LC3 (LD150): a file put back to its committed bytes starts its slice's count again.
const sha256hex = (s) => require('crypto').createHash('sha256').update(s).digest('hex');
const restored = (repo, off, rel, hashAfter, kind = 'modify') => ({ ...sentinelWrite(repo, off, rel), change_kind: kind, hash_after: hashAfter });

it(
  '--pending (LC3): writes undone by a restore to the committed bytes are not the slice\'s; the red after the restore is before its first write',
  withRepo((repo) => {
    commit(repo, -50, ['src/a.js'], 'base a'); // committed bytes: "src/a.js -50\n", before the span
    const committed = sha256hex('src/a.js -50\n');
    stage(repo, ['test/a.js', 'src/a.js']);
    const rows = [
      prompt(0),
      gloveWrite(repo, 3, 'src/a.js'), // abandoned work
      restored(repo, 4, 'src/a.js', sha256hex('abandoned')),
      restored(repo, 8, 'src/a.js', committed), // put back
      ...pendingRows(repo).slice(1),
    ];
    const r = check(repo, rows, PENDING);
    assert.strictEqual(r.json.pending.red.status, 'yes', JSON.stringify(r.json.pending));
    assert.strictEqual(r.json.pending.shown, true);
    assert.strictEqual(r.status, 0);
  }),
);

it(
  '--pending (LC3): a write to other bytes than the committed ones is no restore, so the earlier write still counts',
  withRepo((repo) => {
    commit(repo, -50, ['src/a.js'], 'base a');
    stage(repo, ['test/a.js', 'src/a.js']);
    const rows = [prompt(0), gloveWrite(repo, 3, 'src/a.js'), restored(repo, 8, 'src/a.js', sha256hex('other bytes')), ...pendingRows(repo).slice(1)];
    const r = check(repo, rows, PENDING);
    assert.strictEqual(r.json.pending.red.status, 'no run', JSON.stringify(r.json.pending.red));
    assert.strictEqual(r.status, 1);
  }),
);

it(
  '--pending (LC3): a new file deleted again (absent at HEAD) is a restore too',
  withRepo((repo) => {
    stage(repo, ['test/a.js', 'src/a.js']);
    const rows = [prompt(0), gloveWrite(repo, 3, 'src/a.js'), restored(repo, 8, 'src/a.js', null, 'delete'), ...pendingRows(repo).slice(1)];
    const r = check(repo, rows, PENDING);
    assert.strictEqual(r.json.pending.red.status, 'yes', JSON.stringify(r.json.pending.red));
  }),
);

// R3-10 (Q3; O, 2026-12-03: "commits must check and report blind spots always"): a sub-agent that works in its own
// worktree runs its gates there; the session's log holds none of it. The checker reads the sub-agent transcripts kept
// under the session's id (<claude dir>/projects/<project>/<session>/subagents/*.jsonl), joined on structured fields, and
// names, every time, what it cannot see. A made-up transcript in Claude Code's shape; no session data.
function subAgentTranscript(claudeDir, repo, agent, calls) {
  const dir = path.join(claudeDir, 'projects', '-made-up-project', SID, 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  for (const c of calls) {
    const input = c.command ? { command: c.command } : { file_path: path.join(repo, c.file), content: 'x' };
    lines.push({ type: 'assistant', agentId: agent, sessionId: SID, isSidechain: true, cwd: c.cwd || repo, timestamp: iso(c.off), message: { role: 'assistant', content: [{ type: 'tool_use', id: `tu${c.off}`, name: c.command ? 'Bash' : 'Write', input }] } });
    if (c.noResult) continue;
    lines.push({ type: 'user', agentId: agent, sessionId: SID, isSidechain: true, cwd: c.cwd || repo, timestamp: iso(c.off), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `tu${c.off}`, is_error: c.failed === true, content: 'made up' }] } });
  }
  fs.writeFileSync(path.join(dir, `agent-${agent}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\nNOT JSON\n');
}

it(
  'R3-10 (Q3): a sub-agent\'s slice made in its own worktree is seen from its transcript: with --include-sub-agents it is judged on those runs; without, it is not, and the blind spots say so; every output names what the checker cannot see',
  withRepo((repo) => {
    const claudeDir = path.join(repo, '..', `${path.basename(repo)}-claude`);
    try {
      const sha = commit(repo, 70, ['test/a.js', 'src/a.js'], SLICE_MSG);
      subAgentTranscript(claudeDir, repo, 'a1', [
        { off: 10, file: 'test/a.js' },
        { off: 20, command: `cd ${repo} && node test/a.js > /tmp/red.txt 2>&1`, failed: true },
        { off: 40, file: 'src/a.js' },
        { off: 50, command: 'node test/a.js > /tmp/green.txt 2>&1' },
        ...GATES.map((g, i) => ({ off: 60 + i, command: `${g} > /tmp/gate-${i}.txt 2>&1` })),
        { off: 66, command: 'npm test > /tmp/elsewhere.txt 2>&1', cwd: path.join(path.sep, 'made', 'up', 'other') },
        { off: 67, command: 'node test/slow.js', noResult: true },
        { off: 71, command: 'git commit -F /tmp/msg' },
      ]);
      const rows = [prompt(0), { ...cmd(5, 'ls', false), sub_agent_id: 'a2' }];
      const judged = check(repo, rows, ['--claude-dir', claudeDir, '--include-sub-agents']);
      assert.strictEqual(judged.status, 0, judged.stderr);
      const c = only(judged.json);
      assert.strictEqual(c.sha, sha);
      assert.deepStrictEqual([c.red.status, c.green.status, c.gates.map((g) => g.status), c.shown], ['yes', 'yes', GATES.map(() => 'yes'), true], JSON.stringify(c));
      const t = judged.json.transcripts;
      assert.deepStrictEqual([t.files, t.bad, t.runs, t.writes, t.unanswered, t.other_folder, t.agents, t.missing], [1, 1, 8, 2, 1, 1, ['a1'], ['a2']], JSON.stringify(t));
      const blind = judged.json.blind_spots.join('\n');
      for (const words of ['no exit code', 'another folder', 'a2', 'no result', 'not valid JSON', 'command', 'background']) assert.ok(blind.includes(words), `${words}: ${blind}`);
      const plain = check(repo, rows, ['--claude-dir', claudeDir]);
      assert.strictEqual(only(plain.json).shown, false, 'without the flag the sub-agent\'s runs are not the session\'s evidence');
      assert.ok(plain.json.blind_spots.join('\n').includes('--include-sub-agents'), plain.json.blind_spots.join('\n'));
      const log = path.join(repo, '..', `${path.basename(repo)}-text-events.jsonl`);
      fs.writeFileSync(log, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      const text = run('scripts/leopard-check.js', { args: ['--session', SID, '--log', log, '--repo', repo, '--claude-dir', claudeDir, '--include-sub-agents'] });
      fs.rmSync(log, { force: true });
      assert.ok(text.stdout.includes('Blind spots (what this check cannot see):'), text.stdout);
      const none = check(repo, rows, ['--claude-dir', path.join(claudeDir, 'none')]);
      assert.ok(none.json.blind_spots.join('\n').includes('no sub-agent transcript'), none.json.blind_spots.join('\n'));
    } finally {
      rmrf(claudeDir);
    }
  }),
);

runAll('leopard-check');
