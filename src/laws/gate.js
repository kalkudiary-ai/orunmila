// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * gate.js — the law layer at RUN TIME.
 *
 * Everything else in src/laws/ reads history. This is the part that speaks
 * while the agent is still working, on the Stop hook, before a turn is allowed
 * to end. It is orunmila's first and only path that can refuse anything, and it
 * is deliberately built OUTSIDE src/capture/, which remains observe-only and
 * exits zero forever. Nothing here changes what the capture layer does.
 *
 * ── What it emits ──────────────────────────────────────────────────────────
 *
 * Claude Code's Stop hook reads JSON on stdout:
 *
 *   { decision: 'block', reason }                     refuse the turn; the agent
 *                                                     must keep working and fix it
 *   { hookSpecificOutput: { additionalContext } }     hand the agent a note it can
 *                                                     act on, without stopping it
 *
 * Almost everything here takes the SECOND form, and that is the central design
 * decision, made on measurement rather than taste. Only one law —
 * verification_without_command — has proved precise enough to be worth stopping
 * a turn over. The rest are useful as a nudge and unusable as a wall: a false
 * advisory costs the agent a sentence of attention, while a false block costs
 * the whole session, and the agent that learns the gate is usually wrong learns
 * to route around it.
 *
 * Re-measured 2026-10-28 with scripts/measure-laws.js from this repo's root,
 * over 111 sessions / 796 claimed turns (784 distinct; 12 exact-duplicate
 * rows): verification_without_command fires on 13 turns — 1.6% of claimed
 * turns — and of its 14 findings, 12 are genuine. The two that are not are
 * both bare-`tested` matches ("SIDE_NOT_MINE — tested first, wins any
 * overlap"), the false-positive family assert-extractor.js documents. Across
 * the whole canon the evidentiary laws touch 414 of 796 turns, which is why
 * only this one blocks.
 *
 * An earlier version of this note quoted "18% of claimed turns" and "8 firings
 * in 1,174 turns, every one genuine", measured over a different corpus (194
 * sessions, from the kalku root). Those figures are no longer quoted. The
 * corpora differ, so the new numbers do not refute the old ones directly — but
 * the old PRECISION claim cannot stand in any case, because until 2026-10-28
 * the receipt side of this very law was broken (P0-5): buildReceipts accepted
 * only `undefined` as "exit code not observed" while the capture layer writes
 * `null`, so 98.4% of every command ever captured was filed as a FAILURE. The
 * law was judging against a receipt set that was almost entirely wrong, and
 * its narrow recall (P0-3) was the only thing keeping the firing count low.
 *
 * ── The loop trap ──────────────────────────────────────────────────────────
 *
 * A blocking Stop hook can pin an agent: blocked, responds, blocked again.
 * Claude Code sends `stop_hook_active` in a Stop payload, but the gate does not
 * rely on it: the protection is orunmila's own. Every block is counted
 * against a budget per USER PROMPT; once spent, findings degrade to advice and
 * the exhaustion is RECORDED. A gate that gives up silently is worse than no
 * gate, because it looks like a pass.
 *
 * Per prompt, not per turn: each re-fire after a block opens a turn of its own
 * (capture/turnstate.js), so a per-turn budget restarted on every Stop and the
 * trap stayed open. Before a session's first counted message all blocks share
 * one budget ('p0'); only a session with no turn record falls back to the turn.
 *
 * ── Failure posture ────────────────────────────────────────────────────────
 *
 * This runs on every turn of every session. It must never hang, never throw and
 * never lose the user their work. Any error at all exits 0 silently: a broken
 * law engine is allowed to stop enforcing, and never allowed to stop the agent.
 * ORUNMILA_LAWS=off disables it outright, unless the laws lock is on and the
 * value came from the repository's own .claude settings (Q15, repo-env.js).
 */

const fs = require('fs');
const path = require('path');
const { dataDir, readTurn, readSession, readBetween } = require('../store/eventlog');
const { loadLaws, activeLaws } = require('./load');
const { evaluateTurn } = require('./evaluate');
const { factsLine } = require('./facts');
// Strict proof (ORUNMILA_STRICT_PROOF=1): a green claim needs a proof of pass.
const { strictProofEnabled } = require('./proof');
// Q15 (R3-5): a protection variable the repo's own .claude settings set is read as unset under the laws lock.
const { gateEnv, refusalWords } = require('./repo-env');

const DEFAULT_BLOCK_BUDGET = 2;
const FACTS_HEAD = 'orunmila facts (from the records, not your prose): ';

/** Where the per-turn block counter lives. Orunmila's own state — see the loop-trap note. */
function statePath(sessionId, turnId) {
  const dir = path.join(dataDir(), 'laws-state', String(sessionId || 'unknown'));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, `${turnId || 't0'}.json`);
}

function readState(sessionId, turnId) {
  try {
    return JSON.parse(fs.readFileSync(statePath(sessionId, turnId), 'utf8'));
  } catch {
    return { blocks: 0, law_ids: [] };
  }
}

function writeState(sessionId, turnId, state) {
  try {
    fs.writeFileSync(statePath(sessionId, turnId), JSON.stringify(state));
  } catch {
    /* the counter is best-effort; losing it must never break the turn */
  }
}

/**
 * A short, stable fingerprint of a turn's claim text, kept in the turn's record
 * as the mark that the gate judged that turn (liveGateCounts counts it).
 *
 * It once also drove the P0-4 repeat skip: a claim byte-identical to the
 * previous turn's was not judged, because with the claim read from the
 * transcript that meant the transcript had not caught up. The claim now comes
 * from the Stop payload (N10), so a repeat is a real restatement and is judged
 * like any claim; the block budget is what stops a loop (O, 2026-11-13).
 */
function claimFingerprint(text) {
  return require('crypto').createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
}

/**
 * What the live gate did in one session, read from its own per-turn records:
 * turns it judged, turns it declined to judge, and turns it blocked. `laws
 * --check` replays the laws over the log and cannot see a skip; this is the
 * record of what actually ran, so skips are counted rather than silent.
 * `recorded` is false when the gate left no record for the session at all.
 *
 * Given the session's claim marks, `unrecorded` counts the claimed turns whose
 * record does not carry their claim's fingerprint: no record at all, or one a
 * later Stop overwrote (NF62). Test 41 reads it beside the skips. A claim whose
 * text the log redacted no longer matches, so it counts here too.
 */
function liveGateCounts(sessionId, { claims = null } = {}) {
  const counts = { recorded: false, checked: 0, skipped: 0, skipped_unconfirmed: 0, skipped_repeat: 0, blocked: 0, unreadable: 0 };
  const records = {};
  if (claims) counts.unrecorded = 0;
  const dir = path.join(dataDir(), 'laws-state', String(sessionId || 'unknown'));
  let names;
  try {
    names = fs.readdirSync(dir);
    counts.recorded = true;
  } catch {
    names = [];
  }
  // Turn records only: tN.json. The pN.json files are the per-prompt budget.
  for (const name of names.filter((n) => /^t\d+\.json$/.test(n))) {
    let s;
    try {
      s = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      counts.unreadable++;
      continue;
    }
    records[name.slice(0, -5)] = s;
    if (s.skipped_unconfirmed_claim || s.skipped_stale_claim || s.skipped_capture_writing) {
      counts.skipped++;
      if (s.skipped_unconfirmed_claim) counts.skipped_unconfirmed++;
      else if (s.skipped_stale_claim) counts.skipped_repeat++;
      else counts.skipped_writing = (counts.skipped_writing || 0) + 1; // T66: present only when a turn had one
    } else if (s.claim_fp) {
      counts.checked++;
      if (s.blocks > 0) counts.blocked++;
    }
  }
  if (claims) {
    const byTurn = new Map();
    for (const c of claims) {
      // An unconfirmed claim is recorded with text '' (NF23), so this drops it too.
      if (!c || !c.turn_id || typeof c.text !== 'string' || !c.text.trim()) continue;
      if (!byTurn.has(c.turn_id)) byTurn.set(c.turn_id, []);
      byTurn.get(c.turn_id).push(claimFingerprint(c.text));
    }
    for (const [turn, fps] of byTurn) {
      if (!records[turn] || !fps.includes(records[turn].claim_fp)) counts.unrecorded++;
    }
  }
  return counts;
}

function blockBudget(env = process.env) {
  const raw = parseInt(env.ORUNMILA_LAW_BLOCK_BUDGET || '', 10);
  return Number.isInteger(raw) && raw >= 0 ? raw : DEFAULT_BLOCK_BUDGET;
}

/**
 * The facts line is opt-in: ORUNMILA_FACTS_LINE=1 and nothing else. Off, the
 * gate prints exactly what it printed before the facts line existed.
 */
function factsLineEnabled() {
  return process.env.ORUNMILA_FACTS_LINE === '1';
}

/**
 * G1 (LD416): ORUNMILA_GATE_SESSION_RECEIPTS=1 and nothing else. On, what the
 * session's earlier turns read, wrote or ran counts as a receipt for the
 * receipt, grep and absolute laws (evaluate.js withPriorReceipts); a green
 * claim still needs a passing command in the turn it is made. Off, the gate
 * reads the turn alone and prints exactly what it printed before.
 */
function sessionReceiptsEnabled() {
  return process.env.ORUNMILA_GATE_SESSION_RECEIPTS === '1';
}

/**
 * GATE3b (LD416): ORUNMILA_GATE_READ_CONTENT=1 and nothing else. On, a phrase
 * quoted from a file the turn read in full is a receipt when the file's bytes on
 * disk still hash to what the record holds (contentReader). Off, a read's receipt
 * is its path alone, as before.
 */
function readContentEnabled() {
  return process.env.ORUNMILA_GATE_READ_CONTENT === '1';
}

// A file above this size is not opened for a phrase: the Stop hook must stay fast.
const CONTENT_CAP = 2 * 1024 * 1024;

/**
 * GATE3b (LD416): a reader of the bytes a full read saw. Given the recorded path
 * and hash, it answers the file's text only while the file's sha256 is that hash
 * (the bytes are what the turn read), else null: a missing, changed or oversized
 * file is no receipt. One answer per path and hash for one check.
 */
function contentReader() {
  const cache = new Map();
  return (p, hash) => {
    const key = `${hash} ${p}`;
    if (cache.has(key)) return cache.get(key);
    let text = null;
    try {
      const st = fs.statSync(p);
      if (st.isFile() && st.size <= CONTENT_CAP) {
        const buf = fs.readFileSync(p);
        if (require('../capture/fs-sentinel/hasher').sha256(buf) === hash) text = buf.toString('utf8');
      }
    } catch {
      text = null; // unreadable: no receipt
    }
    cache.set(key, text);
    return text;
  };
}

/**
 * G3, G4 (LD416): ORUNMILA_GATE_ADMISSIONS=1 and nothing else. On, a sentence
 * that says what was not checked, or opens as a guess, is graded by the green
 * law alone (assert-extractor.js ADMISSION_RE, OPENING_HEDGE_RE). Off, every
 * assertion is graded as before.
 */
function admissionsEnabled() {
  return process.env.ORUNMILA_GATE_ADMISSIONS === '1';
}

const turnNumber = (id) => {
  const m = /^t([1-9][0-9]*)$/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

/**
 * G1 (LD416): the session's events from the turns before `turnId` (a lower
 * turn number), a sub-agent's included: its work is the session's. Events with
 * no turn, or of this turn or a later one, are left out, so a replay of an
 * early turn never sees what the session read afterwards.
 */
function priorTurnEvents(sessionEvents, turnId) {
  const n = turnNumber(turnId);
  if (n === null) return [];
  return (sessionEvents || []).filter((e) => {
    const m = turnNumber(e && e.turn_id);
    return m !== null && m < n;
  });
}

/**
 * The Sentinel's writes since the turn's first Glove event, for the facts
 * line. The Sentinel knows no sessions or turns, so a write belongs to the turn
 * by time, as in the reconciler; its window here runs to now, because the gate
 * runs at the turn's end. Null when the turn has no Glove event to start the
 * window from, or the read fails: the line then says the Sentinel was not
 * read, rather than that it saw nothing.
 */
function sentinelWritesSince(turnEvents) {
  try {
    const stamps = turnEvents.map((e) => e.ts).filter(Boolean).sort();
    if (!stamps.length) return null;
    return readBetween(stamps[0], null).filter((e) => e.source === 'fs-sentinel' && e.type === 'file_write');
  } catch {
    return null;
  }
}

/** Render findings as the text the agent actually reads. Terse: it costs context. */
function renderFindings(findings, { blocking }) {
  const lines = [];
  lines.push(
    blocking
      ? 'orunmila — a law you are held to was broken by this turn:'
      : 'orunmila — law findings on this turn (advisory; heuristic, they read your prose, not the facts):'
  );
  for (const f of findings) {
    lines.push('');
    lines.push(`• [${f.law_id}] ${f.message}`);
    if (f.evidence && f.evidence.text) {
      lines.push(`  the sentence: "${String(f.evidence.text).replace(/\s+/g, ' ').slice(0, 220)}"`);
    }
    const ev = f.evidence || {};
    if (ev.pattern_matched_targets && ev.pattern_matched_targets.length) {
      lines.push(`  only pattern-matched, never read: ${ev.pattern_matched_targets.join(', ')}`);
    }
    if (ev.unreceipted_targets && ev.unreceipted_targets.length) {
      // G1 (LD416): with the session's earlier turns read, the finding says so; the field is set only then.
      const where = ev.receipts_scope === 'session' ? 'in this session (this turn or an earlier one)' : 'in this turn';
      lines.push(`  no receipt ${where} for: ${ev.unreceipted_targets.join(', ')}`);
    }
    if (ev.exit_code_laundered_by_pipe && ev.exit_code_laundered_by_pipe.length) {
      lines.push(`  exit code laundered by a pipe (reports the LAST stage only): ${ev.exit_code_laundered_by_pipe[0]}`);
      lines.push('  re-run it without the pipe, or with `set -o pipefail`, so the exit code means something.');
    }
    if (ev.failed_commands && ev.failed_commands.length) {
      lines.push(`  commands that did not exit zero: ${ev.failed_commands.slice(0, 3).join(' | ')}`);
    }
    // Only strict proof sets this field, so with its switch off the text is unchanged.
    if (ev.test_runs && ev.test_runs.length) {
      lines.push(`  test runs that prove no pass: ${ev.test_runs.slice(0, 3).join(' | ')}`);
    }
    if (ev.stale_test_pass) {
      const { command, path } = ev.stale_test_pass;
      lines.push(`  earlier pass is stale: ${command} passed before the write to ${path}; rerun the tests on the current state.`);
    }
    if (f.remedy) lines.push(`  → ${f.remedy}`);
  }
  if (blocking) {
    lines.push('');
    lines.push('Do the work the law asks for, then answer again. Do not restate the claim unchanged.');
  }
  return lines.join('\n');
}

/**
 * Decide what the Stop hook should emit for one turn.
 *
 * Pure apart from the block counter, so it can be tested without a hook. Returns
 * null when there is nothing to say — the overwhelmingly common case, and the
 * one that must cost nothing.
 */
function decideForTurn({ sessionId, turnId, promptId, claimText, promptText, turnEvents, proofEvents, sentinelWrites = [], root, onCheck = () => {}, receipts = null, open = 0, priorEvents = null, lock, budget: budgetGiven, envNotes = [] }) {
  // With the switch on, the facts line comes first, ahead of any finding, and
  // stands alone on a turn with none. Everything after it is unchanged, and a
  // fault in the facts line drops the line, never a finding.
  let facts = null;
  try {
    if (factsLineEnabled()) facts = FACTS_HEAD + factsLine(turnEvents, { root, sentinelWrites });
  } catch {
    facts = null;
  }
  const withFacts = (text) => (facts ? `${facts}\n\n${text}` : text);
  const factsOnly = facts ? { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: facts } } : null;

  // Q15 (R3-5): `lock` and `budgetGiven` as runGate read them; `envNotes`, each repo-set variable it refused, recorded first.
  const loaded = loadLaws({ root, lock });
  const laws = loaded.laws;
  const lawErrors = [...envNotes, ...(loaded.errors || [])];
  const active = activeLaws(laws);
  if (!active.length) {
    onCheck({ findings: [], lawErrors });
    return factsOnly;
  }

  // MR1 (LD319): the claims block's proved: lines, checked exactly, behind ORUNMILA_CLAIMS_BLOCK=1 (Leopard rule 2: the gate runs live)
  // G1 (LD416): priorEvents, the session's earlier turns, only with ORUNMILA_GATE_SESSION_RECEIPTS=1 (runGate reads them).
  // GATE3b (LD416): the content reader, only with ORUNMILA_GATE_READ_CONTENT=1.
  // G3, G4 (LD416): admissions, only with ORUNMILA_GATE_ADMISSIONS=1.
  const res = evaluateTurn({ claimText, promptText, turnEvents, laws: active, strictProof: strictProofEnabled(), proofEvents, receipts, claimsBlock: process.env.ORUNMILA_CLAIMS_BLOCK === '1', priorEvents, contentReader: readContentEnabled() ? contentReader() : null, admissions: admissionsEnabled() });
  if (!res.findings.length) {
    onCheck({ findings: [], lawErrors });
    return factsOnly;
  }

  // T66 (test 66; NF8), with ORUNMILA_GATE_FROM_MARKS=1 only: a tool call of this turn started and has no outcome in
  // the intake's log yet, so capture may still be writing the turn and a missing receipt may only be late. The gate
  // never blocks such a turn: it records a skip, counted like any skip. A turn with nothing blocking is unchanged.
  if (res.blocking.length && open > 0) {
    writeState(sessionId, turnId, Object.assign({}, readState(sessionId, turnId), { skipped_capture_writing: true }));
    onCheck({ skipped: `capture was still writing this turn: ${open} tool call(s) had started with no outcome in the log yet, so the gate does not block it (NF8)`, lawErrors });
    return factsOnly;
  }

  const state = readState(sessionId, turnId);
  const budget = budgetGiven === undefined ? blockBudget() : budgetGiven;
  // The budget is spent per prompt (see the loop-trap note); the turn's own
  // file still records the blocks made in that turn.
  const spent = promptId ? readState(sessionId, promptId).blocks : state.blocks;

  if (res.blocking.length && spent < budget) {
    writeState(sessionId, turnId, Object.assign({}, state, {
      blocks: state.blocks + 1,
      law_ids: (state.law_ids || []).concat(res.blocking.map((f) => f.law_id)),
    }));
    if (promptId) writeState(sessionId, promptId, { blocks: spent + 1 });
    onCheck({ findings: res.findings, blocked: true, lawErrors });
    return {
      decision: 'block',
      reason: withFacts(renderFindings(res.blocking, { blocking: true })),
    };
  }

  // Either nothing blocking, or the budget is spent. If it IS spent, say so out
  // loud in the advisory rather than letting a silenced law read as a pass.
  const exhausted = res.blocking.length > 0 && spent >= budget;
  onCheck({ findings: res.findings, blocked: false, exhausted, lawErrors });
  let text = renderFindings(res.findings, { blocking: false });
  if (exhausted) {
    text =
      `orunmila — the law gate has already stopped this turn ${spent} time(s) and is standing down to avoid trapping you. ` +
      `The finding below is UNRESOLVED, not forgiven; it will be visible at close-out.\n\n` +
      text;
  }
  return { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: withFacts(text) } };
}

/**
 * The Stop-hook entry point. Reads a payload, writes at most one JSON object to
 * stdout, and always exits 0 — a non-zero exit from THIS script would itself
 * block the agent, which is the one thing it must never do by accident.
 */
function runGate(payload, adapter, { root, onCheck, cwd } = {}) {
  // B5 (LD146): the gate's own decision, for a law_gate mark, given only to a caller that asks.
  const report = (c) => {
    try {
      if (onCheck) onCheck(c);
    } catch {
      /* the record of a check must never change the check */
    }
  };
  try {
    // Q15 (R3-5): with the laws lock on, a protection variable the repo's .claude settings set is read as unset.
    // R3e-3: each note names the file the variable came from (the repo's, a parent folder's, the user's own, or one not JSON).
    const g = gateEnv(process.env, root || process.cwd(), cwd || process.cwd());
    const envNotes = g.refused.map((k) => refusalWords(k, g.sources[k]));
    if (String(g.env.ORUNMILA_LAWS || '').toLowerCase() === 'off') {
      report({ skipped: 'the law gate is switched off (ORUNMILA_LAWS=off)' });
      return null;
    }

    const sessionId = adapter.fields.sessionId(payload);
    const { stopKey, stopTurnId, promptId } = require('../capture/turnstate');

    // N10: the transcript is never read here. When Stop fires it can still end
    // on an earlier block of this turn, so its text cannot be confirmed as the
    // turn's own. With no string value in any of the payload's final-text
    // fields the gate judges nothing and records the skip (an empty final
    // message is not judged either, and not recorded): a missed check is
    // visible, a wrong block is harmful.
    const claimText = adapter.fields.finalText(payload);
    // NF62: capture may not have run yet for this Stop, so the turn is found
    // from the counter and this Stop's key, not from the counter alone.
    const turn = stopTurnId(sessionId, stopKey(claimText));
    if (claimText === null) {
      writeState(sessionId, turn, Object.assign({}, readState(sessionId, turn), { skipped_unconfirmed_claim: true }));
      report({ skipped: 'could not confirm the current turn: the Stop payload carried no final message' });
      return null;
    }
    if (!claimText.trim()) {
      report({ skipped: 'the final message is empty, so there was nothing to judge' });
      return null;
    }

    writeState(sessionId, turn, Object.assign({}, readState(sessionId, turn), { claim_fp: claimFingerprint(claimText) }));

    // G1 (LD416): with ORUNMILA_GATE_SESSION_RECEIPTS=1 the session is read once and the earlier turns' events are
    // kept for the receipts; off, the turn alone is read, as before.
    const sessionEvents = sessionReceiptsEnabled() ? readSession(sessionId) : null;
    let turnEvents = sessionEvents ? sessionEvents.filter((e) => e.turn_id === turn) : readTurn(sessionId, turn);
    const priorEvents = sessionEvents ? priorTurnEvents(sessionEvents, turn) : null;
    const promptEvent = turnEvents.find((e) => e.type === 'user_prompt');
    let promptText = promptEvent ? String(promptEvent.text || '') : '';
    let receipts = null;
    let proofEvents;
    let open = 0; // T66: the turn's tool calls with no outcome in the intake's log yet
    // B9 (LD148), off by default: the turn's receipts and prompts from the
    // intake's marks (open questions 2 and 3); no log for the session, or no
    // turn in it the log shows is this Stop's and whole (B9b, LD163), judges
    // from the event log as before.
    if (process.env.ORUNMILA_GATE_FROM_MARKS === '1') {
      const { readSessionMarks, confirmedTurn, openCalls } = require('../opon/gate/turn-marks');
      const all = readSessionMarks(dataDir(), sessionId);
      const t = all && confirmedTurn(all, String(claimText));
      if (t && t.turn) {
        open = openCalls(t.marks).length;
        receipts = require('../opon/gate/receipts').buildReceiptsFromMarks(t.marks);
        promptText = t.promptText;
        // The lexical laws and strict proof read commands: the turn's, from its marks.
        turnEvents = t.marks
          .filter((m) => m.source === 'hook' && m.says === 'exited' && m.target && m.target.kind === 'command')
          .map((m) => ({ type: 'command_run', command: String(m.target.text || ''), exit_code: Number.isInteger(m.detail && m.detail.exit_code) ? m.detail.exit_code : null, failed: (m.detail || {}).exit_status === 'fail', stdout_excerpt: String((m.detail || {}).output_excerpt || '') }));
        if (strictProofEnabled()) proofEvents = require('../opon/gate/receipts').proofEventsFromMarks(t.marks);
      }
    }

    return decideForTurn({
      sessionId,
      turnId: turn,
      promptId: promptId(sessionId),
      claimText: String(claimText),
      promptText,
      turnEvents,
      proofEvents,
      sentinelWrites: factsLineEnabled() ? sentinelWritesSince(turnEvents) : [],
      root: root || process.cwd(),
      onCheck: report,
      receipts,
      open,
      priorEvents,
      lock: g.lock,
      budget: blockBudget(g.env),
      envNotes,
    });
  } catch (e) {
    // A broken law engine may stop enforcing. It may never stop the agent.
    report({ skipped: `the law gate failed: ${e && e.message}` });
    return null;
  }
}

module.exports = { runGate, decideForTurn, renderFindings, statePath, liveGateCounts, blockBudget, factsLineEnabled, strictProofEnabled, sessionReceiptsEnabled, priorTurnEvents, readContentEnabled, contentReader, admissionsEnabled, DEFAULT_BLOCK_BUDGET };
