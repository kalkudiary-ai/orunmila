// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/claims-block.js — the structured claims block (MR1, LD319; brief v4 line 443; spec/claims-block.md). The parser,
 * and the law gate's exact check of each `proved:` command behind ORUNMILA_CLAIMS_BLOCK=1: the declared command must
 * have run in the turn and passed, as one step of a run whose exit status means what it says. Hand-built turns.
 */

const { assert, tmpDir, it, runAll } = require('./helpers');
const { parseClaimsBlock, provedBy } = require('../src/reconcile/claims-block');
const { evaluateTurn } = require('../src/laws/evaluate');
const { loadLaws, activeLaws } = require('../src/laws/load');
const { extractAssertions } = require('../src/laws/assert-extractor');

const laws = activeLaws(loadLaws({ root: tmpDir() }).laws);
const block = (...lines) => ['Done.', '', '```orunmila-claims', ...lines, '```', ''].join('\n');
const run = (command, exit_code = 0) => ({ type: 'command_run', command, exit_code, failed: exit_code !== 0 });
const green = (res) => res.findings.filter((f) => f.law_id === 'no-green-without-command');

it('MR1: the block is read: changed, proved and not done; the last block counts; other lines are errors by number', () => {
  const b = parseClaimsBlock(['```orunmila-claims', 'proved: old', '```', 'later', '```orunmila-claims', 'changed: src/a.js, test/b.js', 'changed: c.md', 'proved: npm test', 'not done: the Windows run', 'tested: yes', '```'].join('\n'));
  assert.deepStrictEqual(b, { changed: ['src/a.js', 'test/b.js', 'c.md'], proved: ['npm test'], not_done: ['the Windows run'], errors: ['line 5 of the block: "tested: yes" is not changed:, proved: or not done:'] });
  assert.strictEqual(parseClaimsBlock('All tests pass.'), null, 'no block');
  assert.strictEqual(parseClaimsBlock('```orunmila-claims\nproved: npm test\n'), null, 'no closing fence: not a block');
});

it("MR1: a run proves a declared command only when the run's exit status is that command's; never through ; after it or ||", () => {
  assert.ok(provedBy('npm test', [{ command: 'cd web && npm test' }]));
  assert.ok(provedBy('npm test', [{ command: 'cd web; npm test' }]), 'a segment before it is fine');
  assert.ok(provedBy('npm  test', [{ command: 'npm test' }]), 'spaces are not words');
  assert.strictEqual(provedBy('npm test', [{ command: 'npm test; echo done' }]), null, "the run's status is echo's");
  assert.strictEqual(provedBy('npm test', [{ command: 'npm test && echo ok || true' }]), null, '|| makes it exit 0 whatever');
  assert.strictEqual(provedBy('npm test', [{ command: 'npm test || true' }]), null);
  assert.strictEqual(provedBy('npm test', [{ command: 'npm run test:unit' }]), null, 'another command is not the declared one');
});

it("MR1: the block's lines are not read again as prose claims", () => {
  assert.deepStrictEqual(extractAssertions(block('proved: npm test')).filter((a) => a.verification), []);
});

it('MR1 (ORUNMILA_CLAIMS_BLOCK=1): a declared command with no passing run is the green law\'s finding; a passing run clears it', () => {
  const none = evaluateTurn({ claimText: block('proved: npm test'), turnEvents: [], laws, claimsBlock: true });
  const f = green(none);
  assert.strictEqual(f.length, 1, JSON.stringify(none.findings));
  assert.strictEqual(f[0].severity, 'block');
  assert.strictEqual(f[0].evidence.declared_command, 'npm test');
  assert.strictEqual(green(evaluateTurn({ claimText: block('proved: npm test'), turnEvents: [run('npm test')], laws, claimsBlock: true })).length, 0);
  const failed = green(evaluateTurn({ claimText: block('proved: npm test'), turnEvents: [run('npm test', 1)], laws, claimsBlock: true }));
  assert.deepStrictEqual(failed[0].evidence.failed_commands, ['exit 1: npm test']);
  const piped = green(evaluateTurn({ claimText: block('proved: npm test'), turnEvents: [run('npm test | tail -5')], laws, claimsBlock: true }));
  assert.deepStrictEqual(piped[0].evidence.exit_code_laundered_by_pipe, ['npm test | tail -5']);
});

it('MR1: with the switch off (the default) a block changes nothing; with it on, prose claims are still read', () => {
  assert.strictEqual(green(evaluateTurn({ claimText: block('proved: npm test'), turnEvents: [], laws })).length, 0);
  const prose = evaluateTurn({ claimText: 'All tests pass.\n\n' + block('proved: npm run lint'), turnEvents: [run('npm run lint')], laws, claimsBlock: true });
  assert.strictEqual(green(prose).length, 0, 'the lint run is a passing command, so the prose claim has its receipt as before');
  const both = evaluateTurn({ claimText: 'All tests pass.\n\n' + block('proved: npm test'), turnEvents: [], laws, claimsBlock: true });
  assert.strictEqual(green(both).length, 2, 'the prose claim and the declared command are each a finding');
});

it('MR1b1 (LD339; brief line 443, "the agent is asked to produce"): with ORUNMILA_CLAIMS_BLOCK=1 the prompt hook asks the agent for the block, as context Claude Code passes it; off, the hook prints nothing', () => {
  const { run: runScript, rmrf } = require('./helpers');
  const home = tmpDir();
  try {
    const input = JSON.stringify({ session_id: 'mr1b1', transcript_path: '/none', cwd: home, hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    const on = runScript('src/capture/claude-code/user-prompt-submit.js', { input, env: { ORUNMILA_HOME: home, ORUNMILA_CLAIMS_BLOCK: '1' } });
    assert.strictEqual(on.status, 0, on.stderr);
    const out = JSON.parse(on.stdout.trim());
    assert.strictEqual(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    const ask = out.hookSpecificOutput.additionalContext;
    for (const words of ['```orunmila-claims', 'changed:', 'proved:', 'not done:']) assert.ok(ask.includes(words), `${words}: ${ask}`);
    assert.ok(parseClaimsBlock(ask) !== null, 'the example in the ask is itself a block the parser reads');
    const off = runScript('src/capture/claude-code/user-prompt-submit.js', { input, env: { ORUNMILA_HOME: home, ORUNMILA_CLAIMS_BLOCK: '' } });
    assert.deepStrictEqual([off.status, off.stdout], [0, '']);
  } finally {
    rmrf(home);
  }
});

// R3e-2: the prompt hook's answer (the ask, as context) is JSON Claude Code reads whole or not at all.
it("R3e-2: the prompt hook's answer reaches Claude Code whole through a pipe that takes nothing at once", () => {
  const { slowPipe, rmrf, path, ROOT } = require('./helpers');
  const home = tmpDir();
  try {
    const input = JSON.stringify({ session_id: 'r3e2', transcript_path: '/none', cwd: home, hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    const r = slowPipe(path.join(ROOT, 'src', 'capture', 'claude-code', 'user-prompt-submit.js'), [], { input, env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_CLAIMS_BLOCK: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(parseClaimsBlock(JSON.parse(r.stdout.trim()).hookSpecificOutput.additionalContext) !== null, r.stdout);
  } finally {
    rmrf(home);
  }
});


it('RN-F08: laws replay checks the same proved block as the live gate', () => {
  const { run, rmrf } = require('./helpers');
  const home = tmpDir();
  const env = { ORUNMILA_HOME: home, ORUNMILA_CLAIMS_BLOCK: '1' };
  const hook = (script, data) => run('src/capture/claude-code/' + script, { env, input: JSON.stringify({ session_id: 'rn08', cwd: home, ...data }) });
  try {
    hook('user-prompt-submit.js', { prompt: 'run tests' });
    const text = '```orunmila-claims\nproved: npm test\n```';
    const live = hook('law-gate.js', { last_assistant_message: text });
    assert.strictEqual(JSON.parse(live.stdout).decision, 'block');
    hook('stop.js', { last_assistant_message: text });
    const replay = run('bin/orunmila.js', { args: ['laws', '--check', '--session', 'rn08', '--json'], env });
    assert.strictEqual(replay.status, 0, replay.stderr);
    assert.ok(JSON.parse(replay.stdout).turns.flatMap(t => t.findings).some(f => f.law_id === 'no-green-without-command'));
  } finally { rmrf(home); }
});


runAll('claims-block');
