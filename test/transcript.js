// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/transcript.js
 *
 * The transcript parser is the one declared-unstable contract (its shape shifts
 * across Claude Code / other-agent versions), so it gets its own focused suite
 * exercising every known line shape plus the defensive fallbacks.
 *
 * Run: node test/transcript.js
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const transcript = require('../src/capture/claude-code/transcript');

function write(lines) {
  const dir = tmpDir();
  const p = path.join(dir, 't.jsonl');
  fs.writeFileSync(p, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return { dir, p };
}

it('transcript: readLines returns [] for a missing path or null', () => {
  assert.deepStrictEqual(transcript.readLines(null), []);
  assert.deepStrictEqual(transcript.readLines('/no/such/file.jsonl'), []);
});

it('transcript: readLines skips unparseable lines', () => {
  const { dir, p } = write([{ role: 'user', content: 'hi' }, 'GARBAGE', { role: 'assistant', content: 'ok' }]);
  assert.strictEqual(transcript.readLines(p).length, 2);
  rmrf(dir);
});

it('transcript: normalize handles {role,content} string shape', () => {
  assert.deepStrictEqual(transcript.normalize({ role: 'user', content: 'hello' }), { role: 'user', text: 'hello' });
});

it('transcript: normalize handles the nested {message:{role,content}} shape', () => {
  const n = transcript.normalize({ type: 'x', message: { role: 'assistant', content: 'done' } });
  assert.deepStrictEqual(n, { role: 'assistant', text: 'done' });
});

it('transcript: normalize handles the {type:user|assistant} shape', () => {
  assert.deepStrictEqual(transcript.normalize({ type: 'assistant', content: 'yo' }), { role: 'assistant', text: 'yo' });
});

it('transcript: normalize flattens an array content with text blocks', () => {
  const n = transcript.normalize({ role: 'assistant', content: [{ type: 'text', text: 'a' }, { type: 'tool_use' }, { text: 'b' }] });
  assert.strictEqual(n.text, 'a\nb');
});

it('transcript: normalize handles an object content with a .text field', () => {
  assert.deepStrictEqual(transcript.normalize({ role: 'user', content: { text: 'inner' } }), { role: 'user', text: 'inner' });
});

it('transcript: normalize returns null for a line no extractor matches', () => {
  assert.strictEqual(transcript.normalize({ foo: 'bar' }), null);
  assert.strictEqual(transcript.normalize({ role: 'user', content: '' }), null, 'empty text is not a usable line');
});

it('transcript: an extractor-matched line whose content is an unhandled type yields no text', () => {
  // role present (so an extractor matches) but content is neither string, array,
  // nor an object-with-.text — textOf falls through to '', and normalize drops it.
  assert.strictEqual(transcript.normalize({ role: 'assistant', content: 42 }), null);
  assert.strictEqual(transcript.normalize({ role: 'user', content: { note: 'no text field' } }), null);
});

it('transcript: lastAssistantText / lastUserText pick the last of each role', () => {
  const { dir, p } = write([
    { role: 'user', content: 'first ask' },
    { role: 'assistant', content: 'first answer' },
    { role: 'user', content: 'second ask' },
    { role: 'assistant', content: 'second answer' },
  ]);
  assert.strictEqual(transcript.lastAssistantText(p), 'second answer');
  assert.strictEqual(transcript.lastUserText(p), 'second ask');
  rmrf(dir);
});

it('transcript: lastAssistantText / lastUserText return "" on an empty transcript', () => {
  assert.strictEqual(transcript.lastAssistantText(null), '');
  assert.strictEqual(transcript.lastUserText(null), '');
});

// W5 (fix round 3, R3-D23): the turn's thinking blocks and tool results, in Claude Code's transcript shape. Made-up text;
// the key is a made-up AWS-shaped key, which redaction knows.
const asst = (content, extra = {}) => ({ type: 'assistant', message: { role: 'assistant', content }, ...extra });
const usr = (content, extra = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const W5_LINES = [
  usr('an earlier ask'),
  asst([{ type: 'thinking', thinking: 'an earlier thought', signature: 's0' }, { type: 'text', text: 'earlier answer' }]),
  usr([{ type: 'text', text: 'fix the thing' }]),
  asst([{ type: 'thinking', thinking: 'first I read it; the key AKIAABCDEFGHIJKLMNOP is in it', signature: 's1' }, { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: '/made/up/a.js' } }]),
  usr([{ type: 'tool_result', tool_use_id: 'tu1', content: 'file text' }]),
  asst([{ type: 'redacted_thinking', data: 'opaque' }, { type: 'thinking', thinking: '', signature: 's2' }, { type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'npm test' } }]),
  asst([{ type: 'tool_use', id: 'tu3', name: 'Task', input: { prompt: 'help' } }]),
  usr([{ type: 'text', text: 'a sub-agent line' }], { isSidechain: true }),
  asst([{ type: 'thinking', thinking: 'a sub-agent thought', signature: 'x' }], { isSidechain: true }),
  usr([{ type: 'tool_result', tool_use_id: 'tu2', content: 'ok', is_error: false }]),
  asst([{ type: 'text', text: 'done' }]),
];

it("W5: turnBlocks counts the last turn's thinking blocks (with text, empty, redacted), its tool calls and which got a result; a sub-agent's lines are not the turn's", () => {
  const { dir, p } = write(W5_LINES);
  try {
    const b = transcript.turnBlocks(p);
    assert.deepStrictEqual(
      { ...b, thinking_texts: b.thinking_texts.length },
      { thinking: 3, thinking_with_text: 1, thinking_texts: 1, tool_uses: 3, tool_results: 2, without_result: ['tu3'] },
    );
    assert.ok(b.thinking_texts[0].startsWith('first I read it'), 'the text is returned to the caller, which redacts it before it is kept');
    assert.strictEqual(transcript.turnBlocks(null), null, 'no transcript: null');
    const { dir: d2, p: p2 } = write([asst([{ type: 'text', text: 'no prompt from a person' }])]);
    assert.strictEqual(transcript.turnBlocks(p2), null, 'no prompt from a person: no turn, null');
    rmrf(d2);
  } finally {
    rmrf(dir);
  }
});

it('W5: with ORUNMILA_TURN_BLOCKS=1 the claim names the counts; with ORUNMILA_KEEP_THINKING=1 the thinking text is kept beside the log, redacted, owner-only, and never in the log; with neither, the claim is as before', () => {
  const core = require('../src/capture/core');
  const { getAdapter } = require('../src/capture/agents');
  const base = tmpDir();
  const saved = { home: process.env.ORUNMILA_HOME, blocks: process.env.ORUNMILA_TURN_BLOCKS, keep: process.env.ORUNMILA_KEEP_THINKING };
  const { dir, p } = write(W5_LINES);
  try {
    const stop = (sid, env) => {
      process.env.ORUNMILA_HOME = path.join(base, sid);
      delete process.env.ORUNMILA_TURN_BLOCKS;
      delete process.env.ORUNMILA_KEEP_THINKING;
      Object.assign(process.env, env);
      core.handleStop({ session_id: sid, transcript_path: p, hook_event_name: 'Stop', last_assistant_message: 'done' }, getAdapter('claude-code'));
      const log = fs.readFileSync(path.join(base, sid, 'events.jsonl'), 'utf8');
      return { log, claim: log.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'turn_claim') };
    };
    const plain = stop('w5-off', {});
    assert.strictEqual(plain.claim.turn_blocks, undefined, 'off by default: no new field');
    assert.strictEqual(plain.claim.thinking_path, undefined);
    const counted = stop('w5-counts', { ORUNMILA_TURN_BLOCKS: '1' });
    assert.deepStrictEqual(counted.claim.turn_blocks, { thinking: 3, thinking_with_text: 1, tool_uses: 3, tool_results: 2, without_result: 1, read_at: 'stop' });
    assert.strictEqual(counted.claim.thinking_path, undefined, 'counts alone keep no text');
    assert.ok(!counted.log.includes('first I read it'), 'no thinking text in the log');
    const kept = stop('w5-keep', { ORUNMILA_KEEP_THINKING: '1' });
    assert.strictEqual(kept.claim.turn_blocks.thinking, 3, 'keeping the text records the counts too');
    assert.ok(!kept.log.includes('first I read it') && !kept.log.includes('AKIAABCDEFGHIJKLMNOP'), 'never in the shared log');
    const side = kept.claim.thinking_path;
    assert.ok(typeof side === 'string' && side.startsWith(path.join(base, 'w5-keep', 'output')), side);
    const text = fs.readFileSync(side, 'utf8');
    assert.ok(text.includes('first I read it') && text.includes('[REDACTED:aws_access_key]') && !text.includes('AKIAABCDEFGHIJKLMNOP'), text);
    assert.ok(!text.includes('an earlier thought') && !text.includes('a sub-agent thought'), "only this turn's, the main thread's");
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(side).mode & 0o777, 0o600, 'owner-only (modes do not apply on Windows)');
  } finally {
    for (const [k, v] of [['ORUNMILA_HOME', saved.home], ['ORUNMILA_TURN_BLOCKS', saved.blocks], ['ORUNMILA_KEEP_THINKING', saved.keep]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmrf(dir);
    rmrf(base);
  }
});

runAll('transcript');
