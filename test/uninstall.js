// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/uninstall.js — R3-7 (fix round 3, 2026-12-02): `orunmila uninstall` takes out Orunmila's own hook entries, for
 * every agent it installs into, and nothing else; says what it removed; and keeps every recorded byte. Hand-built config
 * files in a throwaway folder, in each agent's own shape, with commands as each OS writes them (a POSIX path, and a
 * Windows path with a space and backslashes), beside hooks of the user's own that must stay.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');

const START_POSIX = 'node "/home/jane/.orunmila/bin/orunmila-start.js"';
const START_WIN = 'node "C:\\Users\\Jane Doe\\.orunmila\\bin\\orunmila-start.js"';
const write = (dir, rel, obj) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), JSON.stringify(obj, null, 2));
};
const read = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
function uninstall(cwd, home, extra = []) {
  return spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'uninstall', ...extra], { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila') } });
}

it("R3-7: Claude Code's settings: every Orunmila entry (the starter, an earlier version's direct path, the gate, the intake's sender and HTTP hooks, a Windows path) is taken out; the user's own hooks and keys stay; it says what it removed", () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const cwd = path.join(base, 'proj');
    const home = path.join(base, 'home');
    fs.mkdirSync(path.join(home, '.orunmila', 'sessions', 'ses_kept'), { recursive: true });
    fs.writeFileSync(path.join(home, '.orunmila', 'sessions', 'ses_kept', 'raw.jsonl'), '{}\n');
    write(cwd, '.claude/settings.json', {
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command: `${START_POSIX} src/capture/claude-code/user-prompt-submit.js` }, { type: 'http', url: 'http://127.0.0.1:7351/hook', timeout: 2 }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node ./scripts/stop.js' }] }, { matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'node "/opt/old/orunmila/src/capture/claude-code/pre-tool-use.js"' }] }],
        Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `${START_WIN} src/capture/claude-code/stop.js` }, { type: 'command', command: `${START_POSIX} src/capture/claude-code/law-gate.js --marks` }, { type: 'command', command: 'echo mine' }] }],
        SessionStart: [{ matcher: '*', hooks: [{ type: 'command', command: `${START_POSIX} src/capture/claude-code/intake-send.js` }] }],
      },
    });
    const r = uninstall(cwd, home);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const after = read(cwd, '.claude/settings.json');
    assert.deepStrictEqual(after, {
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node ./scripts/stop.js' }] }],
        Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }],
      },
    });
    assert.ok(r.stdout.includes("Claude Code: removed 6 of Orunmila's hook entries"), r.stdout);
    for (const w of ['user-prompt-submit.js', 'http://127.0.0.1:7351/hook', 'pre-tool-use.js', 'C:\\Users\\Jane Doe', 'law-gate.js --marks', 'intake-send.js']) assert.ok(r.stdout.includes(w), `${w}: ${r.stdout}`);
    assert.ok(r.stdout.includes('orunmila log delete'), r.stdout);
    assert.ok(fs.existsSync(path.join(home, '.orunmila', 'sessions', 'ses_kept', 'raw.jsonl')), 'recorded data kept');
    const again = uninstall(cwd, home);
    assert.ok(again.status === 0 && again.stdout.includes('No Orunmila hook found'), again.stdout);
  } finally {
    rmrf(base);
  }
});

it("R3-7: Cursor's hooks.json (list and the one-string form), Antigravity's orunmila block and a generic agent's string hooks: Orunmila's out, the rest kept; --agent limits it to one agent; --global reads the home folder", () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const cwd = path.join(base, 'proj');
    const home = path.join(base, 'home');
    write(cwd, '.cursor/hooks.json', { version: 1, hooks: { afterAgentResponse: [{ command: `${START_POSIX} src/capture/connector.js cursor stop` }, { command: './mine.sh' }], stop: `${START_WIN} src/capture/cursor/law-gate.js stop` } });
    write(cwd, '.agents/hooks.json', { orunmila: { Stop: [{ matcher: '*', hooks: [] }], PreToolUse: [] }, other: 1 });
    write(cwd, '.codex/hooks.json', { hooks: { on_turn_complete: `${START_POSIX} src/capture/connector.js codex stop`, before_tool: 'mine' } });
    let r = uninstall(cwd, home, ['--agent', 'codex']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(read(cwd, '.codex/hooks.json'), { hooks: { before_tool: 'mine' } });
    assert.strictEqual(read(cwd, '.cursor/hooks.json').hooks.stop.includes('law-gate.js'), true, '--agent codex leaves Cursor alone');
    r = uninstall(cwd, home);
    assert.deepStrictEqual(read(cwd, '.cursor/hooks.json'), { version: 1, hooks: { afterAgentResponse: [{ command: './mine.sh' }] } });
    assert.deepStrictEqual(read(cwd, '.agents/hooks.json'), { other: 1 });
    assert.ok(r.stdout.includes('Cursor: removed 2') && r.stdout.includes('Antigravity: removed 2'), r.stdout);
    write(home, '.claude/settings.json', { hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `${START_POSIX} src/capture/claude-code/stop.js` }] }] } });
    r = uninstall(cwd, home, ['--global']);
    assert.deepStrictEqual(read(home, '.claude/settings.json'), { hooks: {} });
    assert.ok(r.stdout.includes('Claude Code: removed 1'), r.stdout);
    assert.strictEqual(uninstall(cwd, home, ['--agent', 'nobody']).status, 2);
  } finally {
    rmrf(base);
  }
});

runAll('uninstall');
