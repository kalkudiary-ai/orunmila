// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * core.js — agent-agnostic capture engine.
 *
 * The four lifecycle handlers below contain ALL the capture logic that used to
 * live inside src/capture/claude-code/*.js. Each takes a parsed hook payload and
 * an agent adapter (from agents.js) and writes canonical events. The per-agent
 * hook scripts are now tiny: read stdin JSON, pick the adapter, call the matching
 * handler. Adding an agent never re-implements diffing, hashing, sidecars, turn
 * counting, or reconciliation — only the adapter's field/tool mapping changes.
 *
 * Same contract as before: every handler is observe-only and must never throw or
 * block the agent. Callers wrap in try/catch and always exit 0.
 */

const fs = require('fs');
const path = require('path');
const { append, readTurn, TYPES, dataDir } = require('../store/eventlog');
const { unifiedDiff } = require('../reconcile/difftool');
const { sha256 } = require('./fs-sentinel/hasher');
const { redactString } = require('../store/secrets');
const legacy = require('../store/legacy');
const { bumpTurn, writeTurnId, closeTurn, stopKey, isTurnOpen, turnId } = require('./turnstate');
const { reconcileAndPersist } = require('../reconcile');
const { renderTurn } = require('../render/terminal');
const { deriveVcsEvents } = require('./vcs-evidence');
const defaultTranscript = require('./transcript');
const { LISTING_TOOLS, readRange } = require('./agents'); // readRange: LD94, shared with the mark adapters (LD121)

// OFF BY DEFAULT: ORUNMILA_EXACT_CAPTURE=1 records a failed command's real exit
// code and output (NF22) and how much of a file a read returned (LD94). Off,
// capture writes exactly what it wrote before.
function exactCapture() {
  return process.env.ORUNMILA_EXACT_CAPTURE === '1';
}

// --- shared fs helpers (moved verbatim from the claude-code hooks) ----------

function cacheSlot(sessionId, filePath) {
  return path.join(dataDir(), 'cache', sessionId || 'unknown', encodeURIComponent(filePath) + '.before');
}

function ensureCacheSlot(sessionId, filePath) {
  const dir = path.join(dataDir(), 'cache', sessionId || 'unknown');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, encodeURIComponent(filePath) + '.before');
}

// Real file reads become provenance SOURCES: hash + size so lineage can say "B
// was written in a turn that read A (sha …)". Pattern reads carry no single hash.
function readProvenance(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    return { hash: sha256(buf), bytes: buf.length };
  } catch {
    return { hash: null, bytes: null };
  }
}

// Full command output is kept verbatim in a local sidecar (never leaves the
// machine); only an excerpt + pointer go in the JSONL so the log stays small.
function writeOutputSidecar(sessionId, callId, full) {
  if (!full) return null;
  try {
    const dir = path.join(dataDir(), 'output', sessionId || 'unknown');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const slot = path.join(dir, (callId || `cmd-${Date.now()}`) + '.txt');
    fs.writeFileSync(slot, redactString(full).text, { mode: 0o600 });
    return slot;
  } catch {
    return null;
  }
}

function hostOf(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(String(rawUrl)).host;
  } catch {
    return null; // a search query rather than a URL — keep the raw target instead
  }
}

// Failure detection is adapter-aware: ask the adapter for an exit code, then
// fall back to the universal hook-name/error signals.
function isFailure(payload, adapter, response) {
  const code = adapter.fields.exitCode(response || {});
  const hookName = payload.hook_event_name || payload.event || '';
  if (/fail|error/i.test(String(hookName))) return true;
  if (payload.error) return true;
  if (code === null) return false;
  return code !== 0;
}

/**
 * W-D3 (2026-12-03): the payload's working folder as its real path (fs.realpathSync.native: macOS's /var link, a
 * Windows 8.3 short form and a drive letter's case come out as the standalone Sentinel's watch rows name them), or
 * its resolved path when it cannot be resolved; null when the host gives none. Never throws.
 */
function realCwd(payload, adapter) {
  try {
    const c = typeof adapter.fields.cwd === 'function' ? adapter.fields.cwd(payload) : null;
    if (!c) return null;
    try {
      return fs.realpathSync.native(c);
    } catch {
      return path.resolve(c);
    }
  } catch {
    return null;
  }
}

// --- lifecycle handlers -----------------------------------------------------

/**
 * prompt phase: a user message arrived. Bump the turn counter and log the
 * instruction so the task-extractor can later check the diff against what was
 * actually asked (not just against what the agent claims it did).
 */
function handlePrompt(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  const promptTurn = `t${bumpTurn(sessionId, { countPrompt: adapter.fields.promptFromHuman(payload) })}`;
  const event = {
    session_id: sessionId,
    turn_id: promptTurn,
    agent: adapter.id,
    type: TYPES.USER_PROMPT,
    text: adapter.fields.prompt(payload),
  };
  const cwd = realCwd(payload, adapter);
  if (cwd) event.cwd = cwd; // W-D3: absent when the host gives none, so its events are as before
  append(event);
}

/**
 * preTool phase: before a write happens, snapshot the file's current content so
 * postTool can compute a real before/after diff. No-op for non-write tools.
 */
function handlePreTool(payload, adapter) {
  const toolName = adapter.fields.toolName(payload);
  const input = adapter.fields.toolInput(payload);
  const sessionId = adapter.fields.sessionId(payload);
  if (adapter.classifyTool(toolName, input) !== 'write') return;
  const filePath = adapter.fields.filePath(input);
  if (!filePath) return;
  let before;
  try {
    before = fs.readFileSync(filePath, 'utf8');
  } catch {
    before = ''; // file doesn't exist yet — a legit "before" state too
  }
  try {
    // Redacted before it touches disk: the snapshot is a copy of the file, so
    // it would otherwise keep every secret the file holds until postTool runs.
    fs.writeFileSync(ensureCacheSlot(sessionId, filePath), redactString(before).text, { mode: 0o600 });
  } catch {
    /* cache failure must never block the agent's tool call */
  }
}

/**
 * postTool phase: the main ground-truth capture point. Classifies the tool via
 * the adapter and writes the matching canonical event (write/read/command/
 * network/tool). Fires for both success and failure tool results.
 */
function handlePostTool(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  const turn = writeTurnId(sessionId);
  const toolName = adapter.fields.toolName(payload);
  const input = adapter.fields.toolInput(payload);
  const response = adapter.fields.toolResponse(payload);
  const callId = adapter.fields.callId(payload);
  const failed = isFailure(payload, adapter, response);
  const kind = adapter.classifyTool(toolName, input);

  const base = { session_id: sessionId, turn_id: turn, agent: adapter.id, source: 'hook', failed, call_id: callId };
  // Attribute the touch to a sub-agent when the hook fired inside one. Absent on
  // the main thread, so main-thread events stay byte-for-byte as before — only a
  // sub-agent's tool calls carry these, letting the glove show who did what.
  const subAgentId = adapter.fields.subAgentId(payload);
  if (subAgentId) {
    base.sub_agent_id = subAgentId;
    base.sub_agent_type = adapter.fields.subAgentType(payload);
  }

  if (kind === 'write') {
    const filePath = adapter.fields.filePath(input);
    if (!filePath) return;
    let before;
    try {
      before = fs.readFileSync(cacheSlot(sessionId, filePath), 'utf8');
    } catch {
      before = '';
    }
    let after;
    try {
      after = fs.readFileSync(filePath, 'utf8');
    } catch {
      after = ''; // file was deleted as part of this action
    }
    // Both sides are redacted before diffing. The snapshot already was, so a
    // raw `after` would show every untouched secret line as changed; and the
    // diff tool copies both sides to temp files. The kinds go on the event
    // because append() can no longer find them in an already-redacted diff.
    const b = redactString(before);
    const a = redactString(after);
    const event = Object.assign({}, base, {
      type: TYPES.FILE_WRITE,
      path: filePath,
      diff: unifiedDiff(b.text, a.text, filePath),
    });
    const kinds = [...new Set(b.kinds.concat(a.kinds))];
    if (kinds.length) event.redactions = kinds;
    const cwd = realCwd(payload, adapter);
    if (cwd) event.cwd = cwd; // W-D3
    append(event);
    try {
      fs.rmSync(cacheSlot(sessionId, filePath), { force: true });
    } catch {
      /* best effort */
    }
  } else if (kind === 'read' || kind === 'pattern_read') {
    const exact = exactCapture();
    const listing = exact && kind === 'read' && LISTING_TOOLS.test(String(toolName));
    const filePath = adapter.fields.filePath(input) || adapter.fields.pattern(input) || null;
    const prov = kind === 'read' && !listing && adapter.fields.filePath(input)
      ? readProvenance(adapter.fields.filePath(input))
      : { hash: null, bytes: null };
    const event = Object.assign({}, base, {
      type: TYPES.FILE_READ,
      path: filePath,
      hash: prov.hash,
      bytes: prov.bytes,
      // Whether the agent READ the file or merely PATTERN-MATCHED it. Both have
      // always been recorded as file_read, and the pattern_read classification
      // was computed here and then thrown away — so nothing downstream could
      // tell "I read debit.ts" from "I grepped for debit". They are not the same
      // evidence: a pattern match proves a string occurs, a read shows what the
      // code does. Additive and backwards-compatible; events captured before
      // this field simply lack it, and readers fall back to the hash proxy.
      read_kind: kind === 'pattern_read' ? 'pattern' : 'full',
    });
    if (listing) {
      event.read_kind = 'listing';
    } else if (exact && kind === 'read') {
      const r = readRange(input, adapter.fields.readExtent(response));
      if (r) {
        event.read_kind = r.kind;
        event.read_range = r.range;
      }
    }
    append(event);
  } else if (kind === 'command') {
    let full = adapter.fields.stdout(response) + (adapter.fields.stderr(response) ? '\n' + adapter.fields.stderr(response) : '');
    // Exit code from the response if present; otherwise, if the payload itself
    // signalled failure (top-level error / a failure hook), record a non-zero
    // exit rather than null — a known failure shouldn't read as "unknown".
    // With ORUNMILA_EXACT_CAPTURE=1, a host that states the code in its failure
    // payload gives that code, or null when it states none, and its output
    // (NF22): no code is invented.
    const code = adapter.fields.exitCode(response);
    let exitCode = code === null && failed ? 1 : code;
    if (code === null && failed && exactCapture()) {
      const stated = adapter.fields.failureExit(payload);
      if (stated) {
        exitCode = stated.code;
        if (!full) full = String(stated.output || '');
      }
    }
    // Redact the whole output before anything cuts it. Cutting first would
    // split a complete key at the 2000-char mark, and a key with no END line
    // can only be removed by guessing where it stops.
    const clean = redactString(full);
    const outputPath = full.length > 2000 ? writeOutputSidecar(sessionId, callId, full) : null;
    const command = adapter.fields.command(input);
    const run = Object.assign({}, base, {
      type: TYPES.COMMAND_RUN,
      command,
      exit_code: exitCode,
      stdout_excerpt: clean.text.slice(0, 2000),
      output_path: outputPath,
    });
    // append() cannot find these kinds again in already-redacted text.
    if (clean.kinds.length) run.redactions = clean.kinds;
    append(run);
    // A gh/git command's output is durable VCS/CI evidence (merge state, check
    // conclusions, HEAD). Derive typed events from the FULL output so merge and
    // CI state become first-class receipts, not lossy transcript prose. Only on
    // success — a failed command asserts nothing about the world.
    if (!failed) {
      for (const ev of deriveVcsEvents(command, full)) {
        append(Object.assign({}, base, ev));
      }
    }
  } else if (kind === 'network') {
    const target = adapter.fields.url(input);
    append(Object.assign({}, base, {
      type: TYPES.NETWORK_CALL,
      channel: 'network',
      tool_name: toolName,
      host: hostOf(target),
      target: String(target || ''),
    }));
  } else {
    // Generic catch-all — MCP tools, plan tools, anything the agent ships next.
    // Better to log loosely than drop silently.
    const event = {
      type: TYPES.TOOL_CALL,
      tool_name: toolName,
      input,
    };

    // A tool's RESULT is where its evidence lives. A claim answered by an MCP
    // database query has its proof in the returned rows, and recording only the
    // tool name and its input means that claim reads as unevidenced downstream.
    //
    // OFF BY DEFAULT, AND DELIBERATELY SO. events.jsonl is plaintext and
    // unencrypted on disk; since 0.2.2 known secret formats are redacted before
    // it is written, but personal data and unknown formats are not. Tool results
    // are exactly the payloads most likely to carry other
    // people's personal data and live credentials — database rows, user records,
    // a platform's variable listing. Turning this on converts the event log into
    // a store of that data. That is a decision for the person whose machine it
    // is, made knowingly, not a default someone discovers after the fact.
    //
    // Enable with ORUNMILA_CAPTURE_TOOL_RESULTS=1, and read SECURITY.md first.
    if (process.env.ORUNMILA_CAPTURE_TOOL_RESULTS === '1') {
      let text;
      try {
        text = typeof response === 'string' ? response : JSON.stringify(response);
      } catch {
        text = ''; // circular or un-serialisable result — the tool call still counts
      }
      // Bounded hard: enough to name what came back, never a bulk dump. Redacted
      // whole before the cut, for the same reason as command output.
      const clean = redactString(String(text || ''));
      event.result_excerpt = clean.text.slice(0, 2000);
      event.result_bytes = String(text || '').length;
      if (clean.kinds.length) event.redactions = clean.kinds;
    }

    append(Object.assign({}, base, event));
  }
}

/**
 * W5 (fix round 3, R3-D23), OFF BY DEFAULT: with ORUNMILA_TURN_BLOCKS=1 the claim names what the transcript holds of
 * the turn besides its text (`turn_blocks`: thinking blocks, those with text, tool calls, tool results, calls with no
 * result yet; `read_at: 'stop'`, since at the Stop hook the transcript can still lag the turn, N10, so each count is a
 * floor). With ORUNMILA_KEEP_THINKING=1 the counts too, and the thinking text, redacted whole, kept beside the log in the
 * session's owner-only output folder (`thinking_path` names the file); never in the log itself. Off, the claim is as
 * before and the transcript is not read here. Off because both read the whole transcript at every Stop (Claude Code's
 * Stop never reads it otherwise), and thinking text can hold what tool results hold (SECURITY.md).
 */
function turnBlocksOnto(claim, sessionId, turn, transcriptPath, transcript) {
  const keep = process.env.ORUNMILA_KEEP_THINKING === '1';
  if (!keep && process.env.ORUNMILA_TURN_BLOCKS !== '1') return;
  try {
    const read = typeof transcript.turnBlocks === 'function' ? transcript.turnBlocks : defaultTranscript.turnBlocks;
    const b = read(transcriptPath);
    if (!b) return;
    claim.turn_blocks = { thinking: b.thinking, thinking_with_text: b.thinking_with_text, tool_uses: b.tool_uses, tool_results: b.tool_results, without_result: b.without_result.length, read_at: 'stop' };
    if (keep && b.thinking_texts.length) {
      const dir = path.join(dataDir(), 'output', sessionId || 'unknown');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const slot = path.join(dir, `thinking-${encodeURIComponent(turn)}.txt`);
      fs.writeFileSync(slot, redactString(b.thinking_texts.join('\n\n---\n\n')).text + '\n', { mode: 0o600 });
      claim.thinking_path = slot;
    }
  } catch {
    /* observe-only: the claim is still written without them */
  }
}

/**
 * stop phase: the turn is finished, so the agent's claim text exists for the
 * first time. Log the claim, backfill the prompt if the prompt hook never fired,
 * mark the turn end, reconcile, and return the rendered report for the caller to
 * print (so the user sees it in their terminal immediately).
 */
function handleStop(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  const turn = writeTurnId(sessionId);
  const transcriptPath = adapter.fields.transcriptPath(payload);
  const transcript = adapter.transcript || defaultTranscript;

  // NF23: the claim mark has the gate's N10 flaw unless it reads the same text.
  // An agent whose Stop payload carries the final text never has its claim
  // taken from the transcript, which can still end on an earlier block of the
  // turn; with no string value in any of those fields the mark records none and
  // says it is unconfirmed (an empty final message is recorded '', unmarked).
  const claim = { session_id: sessionId, turn_id: turn, agent: adapter.id, type: TYPES.TURN_CLAIM };
  if (adapter.stopCarriesFinalText) {
    const finalText = adapter.fields.finalText(payload);
    claim.text = finalText === null ? '' : finalText;
    if (finalText === null) claim.claim_unconfirmed = true;
  } else {
    claim.text = payload.claim || payload.response || transcript.lastAssistantText(transcriptPath);
  }
  turnBlocksOnto(claim, sessionId, turn, transcriptPath, transcript);
  append(claim);

  const existingPrompt = readTurn(sessionId, turn).find((e) => e.type === TYPES.USER_PROMPT);
  if (!existingPrompt) {
    append({
      session_id: sessionId,
      turn_id: turn,
      agent: adapter.id,
      type: TYPES.USER_PROMPT,
      text: transcript.lastUserText(transcriptPath),
    });
  }

  append({ session_id: sessionId, turn_id: turn, agent: adapter.id, type: TYPES.TURN_END });

  const report = reconcileAndPersist(sessionId, turn);

  // Mark the turn finished WITHOUT advancing the counter. The law gate is a
  // second Stop hook, run before or after this one (NF62), and it resolves its
  // turn by reading this state and the Stop's key. An eager bump here would hand
  // it a brand-new empty turn, and it would judge nothing while appearing to
  // work. The counter moves on the next write instead, so a continuation with no
  // user prompt still gets a turn of its own rather than folding into this one.
  closeTurn(sessionId, { stop: stopKey(adapter.fields.finalText(payload)) });

  return renderTurn(report);
}

/**
 * sessionEnd phase (CU1, an agent whose adapter names it): the session is over. A turn that is still open, because no
 * stop hook fired (Cursor's print mode fires none), is closed here, its claim the transcript's last assistant text,
 * or none and unconfirmed. A turn a stop already closed, or a session with no record, gets nothing.
 */
function handleSessionEnd(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  if (!isTurnOpen(sessionId) || !readTurn(sessionId, turnId(sessionId)).length) return null;
  const transcript = adapter.transcript || defaultTranscript;
  const text = transcript.lastAssistantText(adapter.fields.transcriptPath(payload));
  const p = Object.assign({}, payload);
  delete p.text;
  if (text) p.text = text;
  return handleStop(p, adapter);
}

// --- generic stdin runner ---------------------------------------------------
// Each per-agent hook script is one line: `runHook('postTool', adapter)`. This
// reads stdin, parses JSON, dispatches to the handler, and ALWAYS exits 0. The
// stop handler's rendered report is written to the last-turn file and stdout.

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function lastTurnReportPath() {
  return path.join(dataDir(), 'last-turn-report.txt');
}

const HANDLERS = {
  prompt: handlePrompt,
  preTool: handlePreTool,
  postTool: handlePostTool,
  stop: handleStop,
  sessionEnd: handleSessionEnd,
};

// R3e-2 (CI on macOS, run 47121080354): end only once stdout has taken what was written. On macOS a pipe takes stdout
// asynchronously, and process.exit drops what it has not taken: a long answer reached its reader cut short (not JSON, so
// no block, no follow-up, no ask at all). An empty write's callback runs after every write before it; a reader that never
// reads still ends the hook after 5 s, and one that closed its end at once.
function exitAfterOutput(code) {
  if (!process.stdout.writableLength) process.exit(code);
  setTimeout(() => process.exit(code), 5000).unref();
  process.stdout.on('error', () => process.exit(code)); // a reader that closed its end: nothing more to wait for
  process.stdout.write('', () => process.exit(code));
}

function runHook(phase, adapter) {
  const raw = readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.exit(0); // never block the agent over a parse hiccup
  }
  try {
    const handler = HANDLERS[phase];
    const out = handler(payload, adapter);
    // 0.2.2: a log written by an older version may hold unredacted secrets.
    // Hooks cannot ask, so tell the user once per session. Claude Code shows
    // a hook's JSON `systemMessage` to the user without blocking or feeding
    // it to the agent; other agents read hook stdout differently (Cursor
    // treats some of it as a decision), so they get the warning from
    // `orunmila status` only.
    if (phase === 'prompt' && adapter.id === 'claude-code') {
      const answer = {};
      if (legacy.isLegacy(dataDir()) && legacy.firstWarningForSession(dataDir(), adapter.fields.sessionId(payload))) answer.systemMessage = legacy.WARNING;
      // MR1b1 (LD339): with ORUNMILA_CLAIMS_BLOCK=1, the agent is asked for the claims block (brief line 443), as context
      // Claude Code gives it with the prompt. The block's module loads only with the switch on (hook reach unchanged).
      if (process.env.ORUNMILA_CLAIMS_BLOCK === '1') answer.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: require('../reconcile/claims-block').ASK };
      if (Object.keys(answer).length) process.stdout.write(JSON.stringify(answer) + '\n');
    }
    if ((phase === 'stop' || phase === 'sessionEnd') && typeof out === 'string') {
      try {
        fs.writeFileSync(lastTurnReportPath(), out + '\n', { mode: 0o600 });
      } catch {
        /* best effort */
      }
      process.stdout.write(out + '\n');
    }
  } catch {
    /* observe-only: a capture error must never surface to the agent */
  }
  exitAfterOutput(0);
}

module.exports = {
  handlePrompt,
  handlePreTool,
  handlePostTool,
  handleStop,
  handleSessionEnd,
  runHook,
  // exported for tests / reuse
  cacheSlot,
  readProvenance,
  writeOutputSidecar,
  hostOf,
  isFailure,
};
