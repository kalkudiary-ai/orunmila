// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KALKU DIGITAL SOLUTIONS LIMITED
'use strict';

require('./helpers').buildMachineOnly('mutation-gate', 'scripts/mutation-gate.js, the publish-time mutation gate'); // W3g (LD342)

/**
 * test/mutation-gate.js — the mutation gate itself (scripts/mutation-gate.js),
 * and NF72: the gate must reach Phase 1's new modules, not only 0.2.2's files.
 *
 * The harness runs on a tiny throwaway repo built here (synthetic), through a
 * child process, so a gate that runs on `require` shows up as a timeout, never
 * as a silent pass.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const GATE = path.join(ROOT, 'scripts', 'mutation-gate.js');
const { spawnGroupSync } = require(GATE);

// Folders whose every .js file must be the target of at least one mutant (NF72).
const COVERED_DIRS = ['src/verify', 'src/opon/intake', 'src/opon/intake/adapters', 'src/opon/ledger', 'src/opon/fixtures'];

/**
 * Run `node -e code` from ROOT in a process group of its own (MG2, LD230): past `timeout` the gate, its
 * suites and their children are all killed, so a gate that hangs leaves nothing running. MG4: this outer
 * launcher uses the group layer only, so it never does the work of the layer a test proves on the gate inside.
 */
function runNode(code, timeout, layers = ['group']) {
  return spawnGroupSync('node', ['-e', code], { cwd: ROOT, timeoutMs: timeout, layers });
}

function node(code, timeout = 30000) {
  const r = runNode(code, timeout);
  assert.strictEqual(r.status, 0, `child exit ${r.status} signal ${r.signal}: ${(r.stderr || '').slice(0, 400)}`);
  return JSON.parse(r.stdout);
}

/** Run runGate on `root` with `mutants` (and `more` options); returns { code, lines }. */
function gate(root, mutants, more = {}) {
  return node(
    `const g = require(${JSON.stringify(GATE)});
     const lines = [];
     const code = g.runGate({ root: ${JSON.stringify(root)}, mutants: ${JSON.stringify(mutants)}, log: (l) => lines.push(l), ...${JSON.stringify(more)} });
     process.stdout.write(JSON.stringify({ code, lines }));`,
  );
}

const line = (ok, title) => `console.log((${ok} ? '\\x1b[32mPASS' : '\\x1b[31mFAIL') + '\\x1b[0m  ${title}');`;

/** A tiny repo: src/add.js and src/neg.js; test/add.js covers add only; test/red.js always fails. */
function fakeRepo() {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, 'src'));
  fs.mkdirSync(path.join(root, 'test'));
  fs.writeFileSync(path.join(root, 'src', 'add.js'), 'module.exports = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(root, 'src', 'neg.js'), 'module.exports = (a) => -a;\n');
  fs.writeFileSync(
    path.join(root, 'test', 'add.js'),
    `const ok = require('../src/add')(2, 3) === 5;\n${line('ok', 'add works')}\nprocess.exit(ok ? 0 : 1);\n`,
  );
  fs.writeFileSync(path.join(root, 'test', 'red.js'), `${line('false', 'always red')}\nprocess.exit(1);\n`);
  return root;
}

const KILL = { id: 'K add subtracts', file: 'src/add.js', test: 'test/add.js', from: 'a + b', to: 'a - b', fails: ['add works'] };

function withRepo(fn) {
  return () => {
    const root = fakeRepo();
    try {
      fn(root);
    } finally {
      rmrf(root);
    }
  };
}

it('requiring the gate runs nothing; it exports runGate and a mutant list whose named suites exist', () => {
  const r = node(
    `const g = require(${JSON.stringify(GATE)});
     process.stdout.write(JSON.stringify({ run: typeof g.runGate, mutants: (g.MUTANTS || []).map((m) => ({ file: m.file, test: m.test || null })) }));`,
  );
  assert.strictEqual(r.run, 'function');
  assert.ok(r.mutants.length >= 66, `only ${r.mutants.length} mutants`);
  const missing = r.mutants.filter((m) => m.test && !fs.existsSync(path.join(ROOT, m.test)));
  assert.deepStrictEqual(missing, []);
});

it('NF72: every .js file in each covered folder of Phase 1 code is the target of at least one mutant', () => {
  const { mutants } = node(`process.stdout.write(JSON.stringify({ mutants: require(${JSON.stringify(GATE)}).MUTANTS.map((m) => m.file) }));`);
  const targets = new Set(mutants);
  const uncovered = [];
  for (const dir of COVERED_DIRS) {
    const files = fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js'));
    assert.ok(files.length > 0, `${dir} has no .js files`);
    for (const f of files) if (!targets.has(`${dir}/${f}`)) uncovered.push(`${dir}/${f}`);
  }
  assert.deepStrictEqual(uncovered, []);
});

it(
  'a mutant runs against the suite it names; killed as predicted, the gate passes',
  withRepo((root) => {
    const r = gate(root, [KILL]);
    assert.strictEqual(r.code, 0, r.lines.join('\n'));
    assert.deepStrictEqual(r.lines.slice(0, 2), ['baseline: every test passes (1 suite(s): test/add.js)', 'killed  K add subtracts (1 test(s) failed)']);
  }),
);

it(
  'a mutant its suite does not catch survives, and the gate fails',
  withRepo((root) => {
    const r = gate(root, [KILL, { id: 'S neg is identity', file: 'src/neg.js', test: 'test/add.js', from: '-a', to: 'a', fails: ['add works'] }]);
    assert.strictEqual(r.code, 1);
    assert.ok(r.lines.includes('SURVIVED  S neg is identity: still passing: add works'), r.lines.join('\n'));
  }),
);

it(
  'a suite that is red before any mutation fails the baseline, naming it, and no mutant runs',
  withRepo((root) => {
    const r = gate(root, [KILL, { ...KILL, id: 'R', test: 'test/red.js', fails: ['always red'] }]);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.lines[0], 'baseline: FAIL (test/red.js, unmutated: exit 1, 0 passed, 1 failed: always red)');
    assert.strictEqual(r.lines.length, 1);
  }),
);

it(
  "F45: baseline only runs every suite to its end however many fail, gives each failure its stderr's last lines, and runs no mutant",
  withRepo((root) => {
    // F46: the runner (test/helpers.js runAll) prints a failure's message on stdout, indented under its FAIL line.
    const said = "console.log('      AssertionError: what the assertion said');";
    fs.writeFileSync(path.join(root, 'test', 'red2.js'), `console.error('boom: the reason');\n${line('false', 'red two')}\n${said}\n${line('true', 'green one')}\nprocess.exit(1);\n`);
    const mutants = [{ ...KILL, id: 'R2', test: 'test/red2.js' }, KILL, { ...KILL, id: 'R', test: 'test/red.js' }];
    const r = gate(root, mutants, { baselineOnly: true });
    assert.strictEqual(r.code, 1);
    assert.deepStrictEqual(r.lines, [
      'baseline: FAIL (test/red2.js, unmutated: exit 1, 1 passed, 1 failed: red two)',
      '  what test/red2.js printed under each failure:\nFAIL  red two\n      AssertionError: what the assertion said',
      '  stderr of test/red2.js, its last lines:\nboom: the reason',
      'baseline: FAIL (test/red.js, unmutated: exit 1, 0 passed, 1 failed: always red)',
      '\nbaseline: FAIL (3 suite(s) run)',
    ]);
    const green = gate(root, [KILL], { baselineOnly: true });
    assert.strictEqual(green.code, 0);
    assert.deepStrictEqual(green.lines, ['baseline: every test passes (1 suite(s))']);
  }),
);

it(
  'MG1: a mutant that makes its suite never end is killed by the suite timeout, and the gate goes on (the Phase 3 close-out hung 31 minutes on one)',
  withRepo((root) => {
    const hang = { ...KILL, id: 'H add never returns', to: '(() => { for (;;); })()' };
    const r = gate(root, [hang, KILL], { suiteTimeoutMs: 2000 });
    assert.strictEqual(r.code, 0, r.lines.join('\n'));
    assert.deepStrictEqual(r.lines.slice(1, 3), ['killed  H add never returns (timed out after 2 s: the suite never ended)', 'killed  K add subtracts (1 test(s) failed)']);
  }),
);

it(
  'MG1: a suite that times out unmutated fails the baseline, naming it',
  withRepo((root) => {
    fs.writeFileSync(path.join(root, 'test', 'slow.js'), 'for (;;);\n');
    const r = gate(root, [{ ...KILL, id: 'T', test: 'test/slow.js' }], { suiteTimeoutMs: 1000 });
    assert.strictEqual(r.code, 1);
    assert.deepStrictEqual(r.lines, ['baseline: FAIL (test/slow.js, unmutated: timed out after 1 s)']);
  }),
);

// MG2 (LD230): no process a suite starts outlives the gate, and none the gate starts outlives this test.
const HANG = { ...KILL, id: 'H add never returns', to: '(() => { for (;;); })()' };

/**
 * test/kid.js: starts a child that never ends, records its own pid and the child's in `pidFile`, then tests add. The
 * child stays in the suite's group with its environment cleared, so only the group kill reaches it (MG2); with
 * `detached`, it leaves for a session and group of its own with its environment kept, so only the sweep does (MG3);
 * with `escaped`, it leaves the group and clears its environment, so only the process tree does (MG4).
 */
const KID_OPTS = { group: 'env: {}', detached: 'detached: true', escaped: 'detached: true, env: {}' };
function addKidSuite(root, pidFile, mode = 'group') {
  fs.writeFileSync(
    path.join(root, 'test', 'kid.js'),
    `const k = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore', ${KID_OPTS[mode]} });
require('fs').appendFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + k.pid + '\\n');
const ok = require('../src/add')(2, 3) === 5;
${line('ok', 'add works')}
process.exit(ok ? 0 : 1);
`,
  );
}

const pidsIn = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\s+/).filter(Boolean).map(Number) : []);
/**
 * F44: a zombie (a process that has ended and whose parent has not yet collected it) is dead: it runs nothing and holds
 * only its pid, yet kill(pid, 0) still answers for it. On Linux the gate's own launcher is a subreaper, so when the gate
 * runs this suite (npm publish's mutation gate), an orphan killed here is handed to that launcher, which never collects
 * it, and stays a zombie until the gate ends. Only Linux needs this: macOS has no subreaper, so its orphans go to launchd,
 * which collects them at once.
 */
function zombie(pid) {
  if (process.platform !== 'linux') return false;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] === 'Z';
  } catch (e) {
    void e;
    return false;
  }
}
function alive(pid) {
  try {
    process.kill(pid, 0);
  } catch (e) {
    return e.code === 'EPERM';
  }
  return !zombie(pid);
}
/** The pids still alive after up to `ms`. */
const SURVIVOR_WAIT_MS = 5000;
function survivors(pids, ms = SURVIVOR_WAIT_MS) {
  const end = Date.now() + ms;
  let left = pids.filter(alive);
  while (left.length && Date.now() < end) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    left = left.filter(alive);
  }
  return left;
}
/** What `ps` says of `pid` now: parent, state (Z: a zombie, dead but still answering kill(pid, 0); R or S: running) and start time. */
function psState(pid) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return `state not read on ${process.platform}`;
  const r = spawnSync('ps', ['-o', 'pid=,ppid=,stat=,lstart=', '-p', String(pid)], { encoding: 'utf8' });
  const row = (r.stdout || '').trim().replace(/\s+/g, ' ');
  return row ? `ps: ${row}` : 'gone from ps';
}
/**
 * MG2b (LD410): nothing recorded may live on. A failure names each survivor on the assertion's first line (the runner
 * prints only a failure's first lines, so run 46306885934, macOS node 18, showed `+ [` and not which pid lived): the run
 * that started it (`roles` name the pids of one run, in the order the suite records them), what it was, and what `ps`
 * says of it at that moment, so a zombie the system has not yet collected is told apart from a process still running.
 */
function assertNoSurvivors(pids, roles = ['suite', 'child']) {
  const left = survivors(pids);
  const runs = pids.length / roles.length;
  const story = left.map((p) => {
    const i = pids.indexOf(p);
    const run = runs === 2 ? `the ${i < roles.length ? 'baseline' : 'mutant'} run's ` : '';
    return `${p} (${run}${roles[i % roles.length]}; ${psState(p)})`;
  });
  assert.strictEqual(left.length, 0, `${left.length} of ${pids.length} still alive ${SURVIVOR_WAIT_MS} ms after the gate ended: ${story.join('; ')}`);
}
/** Kill whatever the test recorded and is still alive, so a red run leaks nothing. */
function reap(pidFile) {
  for (const p of pidsIn(pidFile).filter(alive)) {
    try {
      process.kill(p, 'SIGKILL');
    } catch (e) {
      void e;
    }
  }
}

it(
  "MG2: a suite's own child is killed with the suite, when the suite ends and when it times out",
  withRepo((root) => {
    const pidDir = tmpDir();
    const pidFile = path.join(pidDir, 'pids');
    addKidSuite(root, pidFile);
    try {
      const r = gate(root, [{ ...HANG, test: 'test/kid.js' }], { suiteTimeoutMs: 2000, layers: ['group'] });
      assert.strictEqual(r.code, 0, r.lines.join('\n'));
      const pids = pidsIn(pidFile);
      assert.strictEqual(pids.length, 4, `baseline and mutant runs, suite and child each: ${pids.join(' ')}`);
      assertNoSurvivors(pids);
    } finally {
      reap(pidFile);
      rmrf(pidDir);
    }
  }),
);

it(
  "MG2: a gate that overruns this test's limit is killed with its suite and the suite's child",
  withRepo((root) => {
    const pidDir = tmpDir();
    const pidFile = path.join(pidDir, 'pids');
    addKidSuite(root, pidFile);
    try {
      const mutants = [{ ...HANG, test: 'test/kid.js' }];
      const r = runNode(
        `require(${JSON.stringify(GATE)}).runGate({ root: ${JSON.stringify(root)}, mutants: ${JSON.stringify(mutants)}, log: () => {}, suiteTimeoutMs: 600000, layers: ['group'] });`,
        4000,
      );
      assert.ok(r.timedOut, `the gate ended by itself: exit ${r.status}`);
      const pids = pidsIn(pidFile);
      assert.strictEqual(pids.length, 4, `baseline and mutant runs, suite and child each: ${pids.join(' ')}`);
      assertNoSurvivors(pids);
    } finally {
      reap(pidFile);
      rmrf(pidDir);
    }
  }),
);

/**
 * MG2b (LD410): the case above races. The outer launcher's SIGTERM reaches the gate and, in the gate's group, the gate's
 * own launcher for the hung suite; the gate dies at once (it handles no signal), and the outer launcher, seeing its
 * command gone, SIGKILLed the group that moment, before the inner launcher had acted on its SIGTERM and killed the
 * suite's group. Held off for 3 ms (a loaded runner), the inner launcher died with its kill undone, and the suite and
 * its child lived on: run 46306885934 (macOS node 18) showed that much; provoked here with the inner launcher held on
 * its SIGTERM, both ran the whole wait (ps: Rs and S), neither a zombie. The launcher now keeps the second its timeout
 * promised between SIGTERM and SIGKILL, even once the command is gone.
 * This case provokes the race on purpose, so it fails every time without that second: the command handles nothing and
 * dies at once; a group-mate it started stands in for a launcher inside the group, held 300 ms on its SIGTERM (a
 * scheduler stall, longer than the outer launcher needs to see the command gone, shorter than the second), then kills
 * the detached grandchild it started. A SIGKILL sent the moment the command died stops the group-mate first and leaves
 * the grandchild running.
 */
it('MG2b (LD410): after a timeout, the group keeps its second before the SIGKILL even once the command is gone, so a launcher inside it finishes its own kill', () => {
  const pidDir = tmpDir();
  const pidFile = path.join(pidDir, 'pids');
  const mate = `const d = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore', detached: true });
require('fs').writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + d.pid + '\\n');
process.on('SIGTERM', () => { const end = Date.now() + 300; while (Date.now() < end); process.kill(d.pid, 'SIGKILL'); process.exit(0); });
setInterval(() => {}, 1e6);`;
  const command = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(mate)}], { stdio: 'ignore' }); setInterval(() => {}, 1e6);`;
  try {
    const r = runNode(command, 1500);
    assert.ok(r.timedOut, `the command ended by itself: exit ${r.status}`);
    const pids = pidsIn(pidFile);
    assert.strictEqual(pids.length, 2, `the group-mate and its grandchild: ${pids.join(' ')}`);
    assertNoSurvivors(pids, ['the group-mate standing in for a launcher', 'the detached grandchild only the group-mate kills']);
  } finally {
    reap(pidFile);
    rmrf(pidDir);
  }
});

it(
  "MG3 (LD239): a suite's child that leaves the suite's group (detached: a session and group of its own, as setsid makes) is killed too, when the suite ends and when it times out",
  withRepo((root) => {
    const pidDir = tmpDir();
    const pidFile = path.join(pidDir, 'pids');
    addKidSuite(root, pidFile, 'detached');
    try {
      const r = gate(root, [{ ...HANG, test: 'test/kid.js' }], { suiteTimeoutMs: 2000, layers: ['tag'] });
      assert.strictEqual(r.code, 0, r.lines.join('\n'));
      const pids = pidsIn(pidFile);
      assert.strictEqual(pids.length, 4, `baseline and mutant runs, suite and child each: ${pids.join(' ')}`);
      assertNoSurvivors(pids);
    } finally {
      reap(pidFile);
      rmrf(pidDir);
    }
  }),
);

/**
 * test/kid.js, MG4's deeper case: the suite records its pid and runs a middle process to its end; the middle one starts
 * a child that leaves the group and clears its environment, records both pids, and ends after `holdMs`, orphaning it.
 */
function addGrandkidSuite(root, pidFile, holdMs) {
  const mid =
    "const k = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore', detached: true, env: {} });\n" +
    `require('fs').appendFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + k.pid + '\\n');\n` +
    `setTimeout(() => process.exit(0), ${holdMs});\n`;
  fs.writeFileSync(
    path.join(root, 'test', 'kid.js'),
    `require('fs').appendFileSync(${JSON.stringify(pidFile)}, process.pid + '\\n');
require('child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(mid)}], { stdio: 'ignore' });
const ok = require('../src/add')(2, 3) === 5;
${line('ok', 'add works')}
process.exit(ok ? 0 : 1);
`,
  );
}

const TABLE_READ = process.platform === 'darwin' || process.platform === 'linux'; // elsewhere no table is read: the reach line says so

/** Run the gate with only `layers` over a kid suite, both runs (baseline and a mutant that times out); nothing it recorded may live. */
function noSurvivors(root, write, layers, expected, suiteTimeoutMs) {
  const pidDir = tmpDir();
  const pidFile = path.join(pidDir, 'pids');
  write(pidFile);
  try {
    const r = gate(root, [{ ...HANG, test: 'test/kid.js' }], { suiteTimeoutMs, layers });
    assert.strictEqual(r.code, 0, r.lines.join('\n'));
    const pids = pidsIn(pidFile);
    assert.strictEqual(pids.length, expected, `pids recorded: ${pids.join(' ')}`);
    assertNoSurvivors(pids, expected === 6 ? ['suite', 'middle', 'child'] : ['suite', 'child']);
  } finally {
    reap(pidFile);
    rmrf(pidDir);
  }
}

it(
  "MG4: a suite's child that leaves the suite's group and clears its environment is killed too, with every layer on, as the gate runs, when the suite ends and when it times out",
  withRepo((root) => {
    if (!TABLE_READ) return;
    noSurvivors(root, (f) => addKidSuite(root, f, 'escaped'), undefined, 4, 2000);
  }),
);

it(
  "MG4 exit: the node suite's preload lists that child at the suite's exit, and the launcher looks before a timeout kills the suite",
  withRepo((root) => {
    if (!TABLE_READ) return;
    noSurvivors(root, (f) => addKidSuite(root, f, 'escaped'), ['exit'], 4, 2000);
  }),
);

it(
  "MG4 poll: such a child of the suite's child, orphaned before the suite ends, is followed from the poll",
  withRepo((root) => {
    if (!TABLE_READ) return;
    noSurvivors(root, (f) => addGrandkidSuite(root, f, 1000), ['poll'], 6, 4000);
  }),
);

it(
  'MG4 reaper (Linux with python3): such a child orphaned at once comes back to the launcher, a subreaper',
  withRepo((root) => {
    const probe = node(`process.stdout.write(JSON.stringify({ reach: require(${JSON.stringify(GATE)}).reach() }))`);
    if (!probe.reach.includes('subreaper')) return; // macOS has none: the reach line names the race instead
    noSurvivors(root, (f) => addGrandkidSuite(root, f, 0), ['reaper'], 6, 4000);
  }),
);

it(
  'MG4: the gate declares what it cannot reach, last: a process run as another user, always',
  withRepo((root) => {
    const r = gate(root, [KILL]);
    assert.strictEqual(r.code, 0, r.lines.join('\n'));
    const last = r.lines[r.lines.length - 1];
    assert.ok(last.startsWith('reach: '), `the last line is not the reach line: ${last}`);
    assert.ok(last.includes('not reached: a process run as another user'), last);
  }),
);

it(
  'a mutant whose snippet does not occur exactly once is an error, not a pass',
  withRepo((root) => {
    const r = gate(root, [KILL, { ...KILL, id: 'E', from: 'zzz' }]);
    assert.strictEqual(r.code, 1);
    assert.ok(r.lines.includes('ERROR  E: its snippet occurs 0 times in src/add.js, not once'), r.lines.join('\n'));
  }),
);

// F47 (LD404): a mutant whose code runs on some platforms only (macOS's launchd plist and ps; Linux's /proc) names them,
// and elsewhere the gate does not run it, says so by id with the reason, and never counts it as killed. The 1.0.0
// release (run 46249888824, Linux) stopped on four such mutants, each killed on macOS and unkillable on Linux.
const S = { id: 'S neg is identity', file: 'src/neg.js', test: 'test/add.js', from: '-a', to: 'a', fails: ['add works'] }; // survives when run

it(
  'F47: a mutant naming the platforms its code runs on is not run elsewhere, named with the reason, never counted as killed, and its suite is not run for it; naming this platform, it runs',
  withRepo((root) => {
    // S names a suite that is always red: were it baselined or run, the gate would fail; and S itself survives when run.
    const r = gate(root, [KILL, { ...S, test: 'test/red.js', fails: ['always red'], platforms: ['elsewhere'] }]);
    assert.strictEqual(r.code, 0, r.lines.join('\n'));
    assert.deepStrictEqual(r.lines.slice(0, 4), [
      'baseline: every test passes (1 suite(s): test/add.js)',
      'killed  K add subtracts (1 test(s) failed)',
      `not run  S neg is identity (its code runs only on elsewhere; this is ${process.platform})`,
      `\nmutation gate: PASS (1 mutants, all killed as predicted; 1 not run on ${process.platform}: S)`,
    ]);
    const here = gate(root, [KILL, { ...S, platforms: ['elsewhere', process.platform] }]);
    assert.strictEqual(here.code, 1);
    assert.ok(here.lines.includes('SURVIVED  S neg is identity: still passing: add works'), here.lines.join('\n'));
    assert.strictEqual(here.lines[here.lines.length - 2], '\nmutation gate: FAIL');
  }),
);

it(
  "F47: a platform-bound mutant's snippet is checked on every platform (the file is the same everywhere); a run in which no mutant runs on this platform fails loudly",
  withRepo((root) => {
    const moved = gate(root, [KILL, { ...S, id: 'E', from: 'zzz', platforms: ['elsewhere'] }]);
    assert.strictEqual(moved.code, 1);
    assert.ok(moved.lines.includes('ERROR  E: its snippet occurs 0 times in src/neg.js, not once'), moved.lines.join('\n'));
    const none = gate(root, [{ ...KILL, platforms: ['elsewhere'] }, { ...S, platforms: ['elsewhere'] }]);
    assert.strictEqual(none.code, 1);
    assert.deepStrictEqual(none.lines.slice(0, 2), [`ERROR  no mutant runs on ${process.platform} (2 named, each for another platform)`, '\nmutation gate: FAIL']);
  }),
);

it('F47: every real platform-bound mutant names darwin or linux only (the platforms the gate runs on, W3g), and the zombie check of F46 has one for each', () => {
  const { bound } = node(`process.stdout.write(JSON.stringify({ bound: require(${JSON.stringify(GATE)}).MUTANTS.filter((m) => m.platforms !== undefined).map((m) => [m.id, m.platforms]) }))`);
  assert.ok(bound.length >= 5, `${bound.length} platform-bound mutants; the four of run 46249888824 and F46's Linux twin are expected`);
  for (const [id, p] of bound) assert.ok(Array.isArray(p) && p.length > 0 && p.every((x) => x === 'darwin' || x === 'linux'), `${id}: platforms ${JSON.stringify(p)}`);
  assert.deepStrictEqual(bound.filter(([id]) => id.startsWith('F46-')).flatMap(([, p]) => p).sort(), ['darwin', 'linux']);
});

it("every real mutant's snippet occurs exactly once in its file today, so an edit that moves one fails npm test, not only the phase-end gate", () => {
  const { MUTANTS } = node(`process.stdout.write(JSON.stringify({ MUTANTS: require(${JSON.stringify(GATE)}).MUTANTS }))`);
  const bad = MUTANTS.map((m) => [m.id, fs.readFileSync(path.join(ROOT, m.file), 'utf8').split(m.from).length - 1]).filter(([, n]) => n !== 1);
  assert.deepStrictEqual(bad, []);
});

runAll('mutation-gate');
