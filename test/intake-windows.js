// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KALKU DIGITAL SOLUTIONS LIMITED
'use strict';

/**
 * test/intake-windows.js — the intake on Windows, the parts that can be checked on any OS (Phase 5 plan section 7,
 * slice W2a, LD298). On Windows the intake listens on a named pipe, not a Unix socket file: one per Orunmila home,
 * named from it, so two homes never meet; the command-hook sender, which loads no other repository file (LD122),
 * names the same pipe. The rest of W2 (the intake's suites on windows-latest) runs in CI.
 */

const crypto = require('crypto');
const { assert, path, it, runAll } = require('./helpers');
const { intakePaths } = require('../src/opon/intake/server');
const { sockPath } = require('../src/capture/claude-code/intake-send');

it("W2a (LD298): on Windows the intake's address is a named pipe named from its home; elsewhere the socket file in <home>/intake", () => {
  const home = path.resolve('/Users/someone/.orunmila');
  const hex = crypto.createHash('sha256').update(home).digest('hex').slice(0, 16);
  assert.strictEqual(intakePaths(home, 'win32').sock, `\\\\?\\pipe\\orunmila-intake-${hex}`);
  assert.notStrictEqual(intakePaths(path.resolve('/Users/other/.orunmila'), 'win32').sock, intakePaths(home, 'win32').sock, 'two homes, two pipes');
  assert.strictEqual(intakePaths(home, 'darwin').sock, path.join(home, 'intake', 'intake.sock'));
  assert.strictEqual(intakePaths(home, 'linux').sock, path.join(home, 'intake', 'intake.sock'));
});

it("W2a: the command-hook sender and the gate's sender name the same address as the intake, on every platform", () => {
  const gate = require('../src/capture/claude-code/gate-send').sockPath;
  for (const platform of ['win32', 'darwin', 'linux']) {
    const home = path.resolve('/tmp/some home/.orunmila');
    assert.strictEqual(sockPath(home, platform), intakePaths(home, platform).sock, `intake-send ${platform}`);
    assert.strictEqual(gate(home, platform), intakePaths(home, platform).sock, `gate-send ${platform}`);
  }
});

it('W4b (LD343): on Windows a published pipe name (the home\'s, plus 32 hex) is the address for the intake and both senders; one for another home, or of another shape, is ignored', () => {
  const fs = require('fs');
  const { tmpDir, rmrf } = require('./helpers');
  const gate = require('../src/capture/claude-code/gate-send').sockPath;
  const home = tmpDir();
  try {
    const base = intakePaths(home, 'win32').sock;
    fs.mkdirSync(path.join(home, 'intake'));
    const file = path.join(home, 'intake', 'address');
    const fresh = `${base}-${'ab'.repeat(16)}`;
    fs.writeFileSync(file, fresh + '\n');
    const paths = intakePaths(home, 'win32');
    for (const [who, got] of [['intake', paths.sock], ['intake-send', sockPath(home, 'win32')], ['gate-send', gate(home, 'win32')]]) assert.strictEqual(got, fresh, who);
    assert.strictEqual(paths.address, file);
    const other = intakePaths(path.resolve('/Users/other/.orunmila'), 'win32').sock;
    for (const bad of [`${other}-${'ab'.repeat(16)}`, `${base}-xyz`, `${base}-${'AB'.repeat(16)}`, '\\\\?\\pipe\\anything', '']) {
      fs.writeFileSync(file, bad + '\n');
      for (const [who, got] of [['intake', paths.sock], ['intake-send', sockPath(home, 'win32')], ['gate-send', gate(home, 'win32')]]) assert.strictEqual(got, base, `${who}: ${JSON.stringify(bad)} ignored`);
    }
    assert.strictEqual(intakePaths(home, 'darwin').sock, path.join(home, 'intake', 'intake.sock'), 'elsewhere the socket file, whatever is published');
  } finally {
    rmrf(home);
  }
});

/**
 * B1f on Windows: a removed file's name stays until the last handle on it closes (Node 18's libuv 1.44 removes a file
 * with the classic delete-on-close disposition; POSIX drops the name at once), so while one starter still reads the
 * lock the takeover holder has just removed, every open of that name fails with EPERM (ERROR_ACCESS_DENIED in libuv's
 * table), as does a hard link onto it. CI saw one of eight starters die in openSync in place of refusing (test (node 18
 * / windows-latest) on 838638f: B1f (silence) round 2, exit 1 in place of 3). Here the moment is made on any OS: a
 * preload (helpers-fs-fault.js) makes the named calls on the lock's path fail as Windows does, a bounded number of
 * times, and the real file is reached after. What differs by OS is only the address the winner answers on (a socket
 * file; on Windows a named pipe), read through intakeAnswers; the exit codes and the words are the same on all three.
 */
function startWithFaults(home, faults) {
  const { spawn } = require('child_process');
  const bin = path.join(__dirname, '..', 'bin', 'orunmila.js');
  const env = { ...process.env, ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_TEST_FS_FAULT: JSON.stringify(faults) }; // never the live default port (H2b)
  const c = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers-fs-fault.js'), bin, 'intake', 'run'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const k = { c, out: '', code: undefined };
  c.stdout.on('data', (d) => (k.out += d));
  c.stderr.on('data', (d) => (k.out += d));
  c.on('exit', (code) => (k.code = code));
  return k;
}

it("B1f on Windows: a lock, or a takeover lock, whose name lingers after its removal (EPERM on its open and on a link onto it, as Windows does for a moment) is waited out: a start that loses refuses with exit 3 and its normal words, the one that wins still runs, neither crashes", async () => {
  const fs = require('fs');
  const { tmpDir, rmrf, sleep, intakeAnswers } = require('./helpers');
  const { statusOf } = require('../src/opon/intake/server');
  const home = tmpDir();
  const p = intakePaths(home);
  const kids = [];
  const start = (faults) => {
    const k = startWithFaults(home, faults);
    kids.push(k);
    return k;
  };
  const exited = async (k, ms = 10000) => {
    for (const end = Date.now() + ms; k.code === undefined && Date.now() < end; ) await sleep(20);
    return k.code;
  };
  const shown = (k) => JSON.stringify(k.out.slice(0, 600));
  try {
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    // 1. A loser: the lock names a live pid (this process); its first two reads of the lock fail as on Windows.
    fs.writeFileSync(p.lock, `${process.pid}\n`);
    const lost = start([{ fn: 'readFileSync', path: p.lock, times: 2 }]);
    assert.strictEqual(await exited(lost), 3, `the loser's exit: ${shown(lost)}`);
    assert.ok(lost.out.includes(`orunmila intake: another intake holds ${p.lock} (pid ${process.pid})`), `the normal words: ${shown(lost)}`);
    assert.ok(!lost.out.includes('EPERM'), `the moment is not in the refusal: ${shown(lost)}`);
    assert.strictEqual(fs.readFileSync(p.lock, 'utf8'), `${process.pid}\n`, 'the live lock is untouched');
    // 2. The takeover lock: a dead pid's lock, another starter (this process) mid-takeover; the takeover lock's first two reads fail.
    fs.writeFileSync(p.lock, '999999999\n');
    fs.writeFileSync(p.takeover, `${process.pid}\n`);
    const waiting = start([{ fn: 'readFileSync', path: p.takeover, times: 2 }]);
    assert.strictEqual(await exited(waiting), 3, `the exit under another's takeover: ${shown(waiting)}`);
    assert.ok(waiting.out.includes(`another starter (pid ${process.pid}) is taking over a dead intake's lock (${p.takeover})`), `the normal words: ${shown(waiting)}`);
    assert.deepStrictEqual([fs.readFileSync(p.lock, 'utf8'), fs.readFileSync(p.takeover, 'utf8')], ['999999999\n', `${process.pid}\n`], 'both locks are left for the takeover holder');
    fs.rmSync(p.takeover);
    // 3. The winner: a dead pid's lock; the link onto it fails once, its first two reads fail, and the takeover lock's
    //    removal fails once; it takes the lock over, releases the takeover lock and runs.
    const won = start([{ fn: 'linkSync', arg: 1, path: p.lock, times: 1 }, { fn: 'readFileSync', path: p.lock, times: 2 }, { fn: 'rmSync', path: p.takeover, times: 1 }]);
    assert.ok(await intakeAnswers(home, 10000), `the winner never answered: exit ${won.code}, ${shown(won)}`);
    assert.strictEqual(won.code, undefined, `the winner exited: ${shown(won)}`);
    assert.strictEqual((await statusOf(p.sock)).pid, won.c.pid, 'the one answering is the winner');
    assert.strictEqual(fs.readFileSync(p.lock, 'utf8'), `${won.c.pid}\n`, 'the lock names the winner');
    assert.ok(!fs.existsSync(p.takeover), 'the takeover lock is released');
    assert.ok(!won.out.includes('EPERM'), `the moment is not in the winner's words: ${shown(won)}`);
  } finally {
    for (const k of kids) if (k.code === undefined) k.c.kill('SIGTERM');
    for (const k of kids) await exited(k, 5000);
    for (const k of kids) if (k.code === undefined) k.c.kill('SIGKILL');
    rmrf(home);
  }
});

runAll('intake-windows');
