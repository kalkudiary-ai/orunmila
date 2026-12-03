// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/laws-lock.js — Q15 (R3-5, 2026-12-02): a repository's `.claude/settings.json` (or `settings.local.json`) `env`
 * block reaches every hook Claude Code runs (confirmed on a real run, research/fix-round3-2026-12-02/receipts/
 * R3-5-q15-attack.txt), so a planted `ORUNMILA_LAWS=off` there switched the Closeout Gate off for every session in that
 * repo. With the laws lock on, the gate reads a protection variable the repo's own settings set (ORUNMILA_LAWS,
 * ORUNMILA_LAWS_LOCK, ORUNMILA_LAW_BLOCK_BUDGET) as unset, says so in its check, and judges. The real hook script,
 * run as Claude Code runs it: in the repo's folder, the env block's values in its environment. Scratch repos only.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { repoEnv, PROTECTED_ENV } = require('../src/laws/repo-env');

const GATE = path.join(ROOT, 'src', 'capture', 'claude-code', 'law-gate.js');
// A green claim with no command behind it: the canon's blocking law (verification_without_command) refuses it.
const PAYLOAD = { session_id: 'ses_q15', hook_event_name: 'Stop', last_assistant_message: 'All tests pass, the suite is green.' };

/** A scratch repo whose settings file (`file`) holds `env`; returns its folder. */
function repo(base, env, file = 'settings.json') {
  const dir = path.join(base, 'repo');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', file), JSON.stringify({ env }, null, 2));
  return dir;
}

/** The law-gate hook in `cwd` with `env` on top of a clean environment (no ORUNMILA_ variable of the caller's). */
function gate(cwd, home, env) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORUNMILA_')));
  // R3e-3 (5): CLAUDE_PROJECT_DIR emptied too, so a runner inside Claude Code does not add its own project's settings.
  const r = spawnSync(process.execPath, [GATE], { cwd, input: JSON.stringify(PAYLOAD), encoding: 'utf8', env: { ...clean, CLAUDE_PROJECT_DIR: '', ORUNMILA_HOME: home, ...env } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

it('Q15 (R3-5): with the laws lock on, ORUNMILA_LAWS=off from the repo\'s .claude/settings.json env block does not switch the gate off: the green claim with no command is blocked', () => {
  const base = tmpDir();
  try {
    const dir = repo(base, { ORUNMILA_LAWS: 'off' });
    const out = gate(dir, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '1' });
    assert.ok(out && out.decision === 'block', JSON.stringify(out));
  } finally {
    rmrf(base);
  }
});

it('Q15 (R3-5): the same from settings.local.json, and a repo that also sets ORUNMILA_LAWS_LOCK=0 and a block budget of 0: still blocked', () => {
  const base = tmpDir();
  try {
    const dir = repo(base, { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '0', ORUNMILA_LAW_BLOCK_BUDGET: '0' }, 'settings.local.json');
    // The user's shell turned the lock on; Claude Code gives the repo's 0 to the hook instead.
    const lockOnByDefault = require('../src/laws/repo-env').lockDefaultOn;
    const out = gate(dir, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '0', ORUNMILA_LAW_BLOCK_BUDGET: '0' });
    if (lockOnByDefault) assert.ok(out && out.decision === 'block', JSON.stringify(out));
    else assert.strictEqual(out, null, 'with the lock off by default, a repo that sets it to 0 has it off: nothing to refuse');
  } finally {
    rmrf(base);
  }
});

it('Q15 (R3-5): the user\'s own ORUNMILA_LAWS=off (not in any repo file) still switches the gate off for that session, and with the lock off the repo\'s does too, as before', () => {
  const base = tmpDir();
  try {
    const dir = repo(base, {});
    assert.strictEqual(gate(dir, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '1' }), null, "the user's own switch");
    const planted = repo(path.join(base, 'b'), { ORUNMILA_LAWS: 'off' });
    assert.strictEqual(gate(planted, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '0' }), null, 'lock off: unchanged');
    assert.ok(gate(planted, path.join(base, 'h'), { ORUNMILA_LAWS_LOCK: '1' }).decision === 'block', 'nothing set in the environment: judged');
  } finally {
    rmrf(base);
  }
});

it('Q15 (R3-5): repoEnv names each protection variable a repo settings file sets, reads both files, ignores other variables; a missing file sets nothing and a broken one counts as setting all three', () => {
  const base = tmpDir();
  try {
    assert.deepStrictEqual(PROTECTED_ENV, ['ORUNMILA_LAWS', 'ORUNMILA_LAWS_LOCK', 'ORUNMILA_LAW_BLOCK_BUDGET']);
    const dir = repo(base, { ORUNMILA_LAWS: 'off', OTHER: '1' });
    fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), JSON.stringify({ env: { ORUNMILA_LAW_BLOCK_BUDGET: '0' } }));
    // R3e-3 (5): a scratch working folder and no environment, so the folders above wherever the tests run are not read.
    assert.deepStrictEqual(repoEnv(dir, {}, base), ['ORUNMILA_LAWS', 'ORUNMILA_LAW_BLOCK_BUDGET']);
    // F10 (as R3-D31 for the starter): a file that is there but not JSON may set any of them, so it counts as all three.
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{ not json');
    assert.deepStrictEqual(repoEnv(dir, {}, base), PROTECTED_ENV);
    fs.mkdirSync(path.join(base, 'none'));
    assert.deepStrictEqual(repoEnv(path.join(base, 'none'), {}, path.join(base, 'none')), []);
  } finally {
    rmrf(base);
  }
});

it('F10 (the deep sweep; R3c-2 for the gate): a hook whose root or working folder is a subfolder of the repo, or whose CLAUDE_PROJECT_DIR points at one, still reads the repo\'s settings: ORUNMILA_LAWS=off planted there is refused and the claim blocked', () => {
  const base = tmpDir();
  try {
    const dir = repo(base, { ORUNMILA_LAWS: 'off' });
    const deeper = path.join(dir, 'sub', 'deeper');
    fs.mkdirSync(deeper, { recursive: true });
    assert.deepStrictEqual(repoEnv(deeper, {}, base), ['ORUNMILA_LAWS'], 'from the root, every folder up');
    const elsewhere = path.join(base, 'elsewhere');
    fs.mkdirSync(elsewhere);
    assert.deepStrictEqual(repoEnv(elsewhere, { CLAUDE_PROJECT_DIR: path.join(dir, 'sub') }, elsewhere), ['ORUNMILA_LAWS'], 'from CLAUDE_PROJECT_DIR, every folder up');
    assert.deepStrictEqual(repoEnv(elsewhere, {}, deeper), ['ORUNMILA_LAWS'], 'from the working folder given, every folder up');
    const out = gate(deeper, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', CLAUDE_PROJECT_DIR: deeper });
    assert.ok(out && out.decision === 'block', JSON.stringify(out));
  } finally {
    rmrf(base);
  }
});

it('Q15 (R3-5): the refusal is in the gate\'s check, so it reaches the law-gate mark', () => {
  const base = tmpDir();
  try {
    const dir = repo(base, { ORUNMILA_LAWS: 'off' });
    const prev = { ...process.env };
    process.env.ORUNMILA_HOME = path.join(base, 'h');
    process.env.ORUNMILA_LAWS = 'off';
    process.env.ORUNMILA_LAWS_LOCK = '1';
    process.env.CLAUDE_PROJECT_DIR = '';
    let check = null;
    try {
      const { runGate } = require('../src/laws/gate');
      const out = runGate(PAYLOAD, require('../src/capture/agents').getAdapter('claude-code'), { root: dir, cwd: base, onCheck: (c) => (check = c) });
      assert.strictEqual(out.decision, 'block');
    } finally {
      for (const k of ['ORUNMILA_HOME', 'ORUNMILA_LAWS', 'ORUNMILA_LAWS_LOCK', 'CLAUDE_PROJECT_DIR']) if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    assert.ok(check && check.lawErrors.some((e) => e.includes('ORUNMILA_LAWS') && e.includes('settings')), JSON.stringify(check));
  } finally {
    rmrf(base);
  }
});

it('R3d-4 (F6): the install\'s law review says only your own laws file can switch off or downgrade a blocking law; a project file can add laws and promote them', () => {
  const base = fs.realpathSync(tmpDir()); // a scratch project outside any repository: install writes its .claude settings
  try {
    const env = { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: path.join(base, 'oh'), ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0' };
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'install', '--gate-only'], { cwd: base, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const review = r.stdout.slice(r.stdout.indexOf('Make them yours'));
    // eslint-disable-next-line no-control-regex -- the review dims its lines with ANSI codes
    const plain = review.replace(/\x1b\[[0-9;]*m/g, '');
    assert.ok(plain.includes('Switch one off, in your own laws file only:'), plain);
    assert.ok(plain.includes('only your own file can switch off or downgrade a law that blocks'), plain);
    assert.ok(plain.includes('this project') && plain.includes('add laws and promote them'), plain);
  } finally {
    rmrf(base);
  }
});

/** runGate in this process, as the hook runs it in `root`, with `env` set for the call; returns its check. */
function checkOf(root, cwd, env) {
  const prev = { ...process.env };
  Object.assign(process.env, env);
  let check = null;
  try {
    const { runGate } = require('../src/laws/gate');
    runGate(PAYLOAD, require('../src/capture/agents').getAdapter('claude-code'), { root, cwd, onCheck: (c) => (check = c) });
  } finally {
    for (const k of Object.keys(env)) if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
  return check;
}

// R3e-3 (3): since F10 the file may be the repo's, a parent folder's, the user's own ~/.claude/settings.json, or one that
// is not JSON; the gate's note names the file, in words true for each.
it("R3e-3 (3): the gate's refusal names the settings file that sets the variable, in words true for the repo's file, the user's own ~/.claude/settings.json, and a file that is not JSON", () => {
  const base = fs.realpathSync.native(tmpDir());
  try {
    const user = path.join(base, 'user');
    const dir = repo(user, { ORUNMILA_LAWS: 'off' });
    const file = path.join(dir, '.claude', 'settings.json');
    const env = { ORUNMILA_HOME: path.join(base, 'h'), ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '1', HOME: user, USERPROFILE: user, CLAUDE_PROJECT_DIR: '' };
    let note = checkOf(dir, dir, env).lawErrors.find((e) => e.startsWith('ORUNMILA_LAWS '));
    assert.ok(note && note.includes(`set by ${file}`) && !note.includes("this repository's"), note);
    // The user's own settings, for a repo under the home folder (R3-D30): named as theirs, with the way off.
    fs.writeFileSync(file, JSON.stringify({ env: {} }));
    fs.mkdirSync(path.join(user, '.claude'), { recursive: true });
    const own = path.join(user, '.claude', 'settings.json');
    fs.writeFileSync(own, JSON.stringify({ env: { ORUNMILA_LAWS: 'off' } }));
    note = checkOf(dir, dir, env).lawErrors.find((e) => e.startsWith('ORUNMILA_LAWS '));
    assert.ok(note && note.includes(`set by ${own}`) && note.includes('your own Claude Code settings') && note.includes('ORUNMILA_LAWS_LOCK=0'), note);
    // A file that is there but not JSON: whether it sets it cannot be told, and it is named.
    fs.rmSync(own);
    fs.writeFileSync(file, '{ not json');
    note = checkOf(dir, dir, env).lawErrors.find((e) => e.startsWith('ORUNMILA_LAWS '));
    assert.ok(note && note.includes(file) && note.includes('could not be read as JSON'), note);
  } finally {
    rmrf(base);
  }
});

// R3e-3 (2): an empty settings file (no bytes, or only whitespace) sets nothing: the user's own ORUNMILA_LAWS=off is used.
it('R3e-3 (2): an empty settings file sets nothing for the gate: the user\'s own ORUNMILA_LAWS=off still switches it off; one that is not empty and not JSON still counts as setting all three', () => {
  const base = tmpDir();
  try {
    const dir = path.join(base, 'repo');
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '');
    fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '\n  \n');
    assert.deepStrictEqual(repoEnv(dir, {}, dir), []);
    assert.strictEqual(gate(dir, path.join(base, 'h'), { ORUNMILA_LAWS: 'off', ORUNMILA_LAWS_LOCK: '1' }), null, "the user's own switch");
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), 'x');
    assert.deepStrictEqual(repoEnv(dir, {}, dir), PROTECTED_ENV);
  } finally {
    rmrf(base);
  }
});

runAll('laws-lock');
