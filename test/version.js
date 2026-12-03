// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/version.js — issue 2 (0.2.4): `orunmila --version` (and `-v`, `version`) prints the installed version
 * and exits 0; before 0.2.4 it printed the 49-line usage text and exited 1.
 */

const { assert, path, ROOT, it, runAll } = require('./helpers');
const { spawnSync } = require('child_process');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');
const { version } = require('../package.json');

it('issue 2: --version, -v and version print the package version, one line, exit 0', () => {
  for (const flag of ['--version', '-v', 'version']) {
    const r = spawnSync(process.execPath, [BIN, flag], { encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, `${version}\n`, ''], flag);
  }
});

it('an unknown command still prints the usage and exits 1; no command prints it and exits 0', () => {
  const bad = spawnSync(process.execPath, [BIN, 'no-such-command'], { encoding: 'utf8' });
  const none = spawnSync(process.execPath, [BIN], { encoding: 'utf8' });
  assert.deepStrictEqual([bad.status, bad.stdout.startsWith('orunmila - '), none.status, none.stdout.startsWith('orunmila - ')], [1, true, 0, true]);
});

// R3-8 (2026-12-02, TODO "Small items"): asking for help is not an error. `--help`, `-h` and `help` print the usage and
// exit 0, as most tools do; before, they fell through the unknown-command path and exited 1.
it('R3-8: --help, -h and help print the usage and exit 0', () => {
  for (const flag of ['--help', '-h', 'help']) {
    const r = spawnSync(process.execPath, [BIN, flag], { encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.stdout.startsWith('orunmila - '), r.stderr], [0, true, ''], flag);
  }
});

// R3e-2 (CI on macOS, node 18 and 20, run 47121080354): the help (8.5 KB) reached a test cut short, without its last
// lines: it was printed, then process.exit ran before the pipe had taken it. Every answer printed before the CLI ends
// now arrives whole, with its exit code, through a pipe that takes nothing at once (helpers.slowPipe).
it('R3e-2: the help, the version and an unknown command\'s usage arrive whole through a pipe that takes nothing at once, with their exit codes', () => {
  const { slowPipe } = require('./helpers');
  for (const [argv, code] of [[['help'], 0], [['--help'], 0], [[], 0], [['--version'], 0], [['no-such-command'], 1]]) {
    const whole = spawnSync(process.execPath, [BIN, ...argv], { encoding: 'utf8' });
    const slow = slowPipe(BIN, argv);
    assert.deepStrictEqual([slow.status, slow.stdout.length, slow.stderr], [code, whole.stdout.length, ''], argv.join(' ') || '(none)');
    assert.strictEqual(slow.stdout, whole.stdout, argv.join(' ') || '(none)');
  }
  assert.ok(slowPipe(BIN, ['help']).stdout.includes('\nDocs: docs/START.md'), 'the last line is there');
});

it('R3e-2: orunmila log delete lists every file it would delete, whole, before it exits 1', () => {
  const { slowPipe, tmpDir, rmrf, fs } = require('./helpers');
  const home = tmpDir();
  try {
    fs.writeFileSync(path.join(home, 'events.jsonl'), '{}\n');
    for (let i = 0; i < 3; i++) fs.mkdirSync(path.join(home, 'reports', `session-${i}`), { recursive: true });
    const whole = spawnSync(process.execPath, [BIN, 'log', 'delete'], { encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home } });
    const slow = slowPipe(BIN, ['log', 'delete'], { env: { ...process.env, ORUNMILA_HOME: home } });
    assert.ok(whole.stdout.includes('This would permanently delete:') && whole.stdout.includes('Re-run as'), whole.stdout);
    assert.deepStrictEqual([slow.status, slow.stdout], [1, whole.stdout]);
  } finally {
    rmrf(home);
  }
});

runAll('version');
