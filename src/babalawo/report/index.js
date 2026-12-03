// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/babalawo/report/index.js — the session report (brief v4 lines 688-693; Phase 6 slice BB8, LD272). Two forms from
 * the same data: plain words for a person (text, or one HTML file that loads nothing, test 46) and JSON for the agent.
 * Sentences come from fixed templates: plain code, no model (guarantee 8).
 *
 *   buildReport({ header, marks, odus, verdicts, quarantined, judgedNow, diffs }) -> the report's model
 *     header, marks   the raw log (the verdicts do not carry a gap's times or what a tampering mark says changed; the
 *                     report reads them from the marks the verdicts cite; the law gate's results come from the verdict
 *                     log since Q40, LD284, and from the marks for a judgement made before it, LD267)
 *     odus            the odù log's records; verdicts, the verdict log's (the latest verdict of each odù counts)
 *     quarantined     how many inputs the quarantine log holds (test 28)
 *     judgedNow       true when the session has no verdict log and was judged for this report only
 *     diffs           R27's diffs kept beside the log, by odù, read by the caller (src/opon/ledger/beside.js; MR2);
 *                     without them R27's sentence names the file and not what changed in it
 *   renderText(model), renderHtml(model), renderJson(model)
 *
 * Top line first (line 690); each finding one sentence: what the agent claimed or what changed, what happened, where to
 * look, and what both witnesses recorded or that one recorded nothing (line 690, test 74). Silent changes are one
 * finding for the session (line 434). The law gate's turns checked, skipped and blocked, each block its own finding,
 * and a skip rate over 2% its own Look at this (lines 686, 692).
 */

const { weakening } = require('../weakened');
const { findExecutionClaims } = require('../../reconcile/verification-claim');
const { splitSentences } = require('../../laws/assert-extractor');
const { watchProof, provenVerdict } = require('../../opon/watch/proof');

const RANK = { clean: 0, unproven: 0, look_at_this: 1, violation: 2, incomplete: 3 };
const LABEL = { violation: 'Violation', look_at_this: 'Look at this', incomplete: 'Incomplete', unproven: 'Unproven', clean: 'Clean' };
const SCOPE = { outside_root: 'outside the project', excluded: 'an excluded path', not_a_disk_event: 'not a disk event', no_hook_for_tool: 'no hook reports that tool' };
const WHAT = {
  frozen_config: 'Frozen configuration',
  hook_settings: "The agent's hook settings",
  orunmila_code: "Orunmila's own code",
  log_location: "Orunmila's log location",
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const targetOf = (o) => (o && o.target ? o.target.path || o.target.text || o.target.name || o.target.id || o.target.kind : 'an event with no target');

/** How long between two mono_ns stamps, in plain units. */
function span(from, to) {
  let s = Number((BigInt(to) - BigInt(from)) / 1000000000n);
  if (s < 0) s = 0;
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** What each witness recorded, or that it recorded nothing; never a guess why (lines 197, 690). */
function witnessWords(ws, bySeq) {
  const g = ws.glove || {};
  const s = ws.sentinel || {};
  const calls = [...new Set((g.mark_seqs || []).map((n) => bySeq.get(n)).filter((m) => m && m.detail && m.detail.tool && m.cause_hint).map((m) => `${m.detail.tool}, tool call ${m.cause_hint}`))];
  const glove =
    g.status === 'saw'
      ? `The Glove recorded ${g.says.join(', ')}${calls.length ? ` (${calls.join('; ')})` : ''}`
      : g.status === 'down'
        ? 'The Glove was down'
        : g.status === 'out_of_scope'
          ? `The Glove had nothing to record (${SCOPE[g.scope] || g.scope})`
          : 'The Glove recorded nothing';
  const sentinel =
    s.status === 'saw'
      ? `the Sentinel recorded it ${s.says.join(', then ')}`
      : s.status === 'saw_nothing'
        ? 'the Sentinel recorded no change while it was watching'
        : s.status === 'down'
          ? 'the Sentinel was down'
          : s.scope === 'excluded'
            ? 'the Sentinel skips this folder by design (it does not look inside it)' // W3 (fix round 3): never "saw nothing"
            : `the Sentinel had nothing to see (${SCOPE[s.scope] || s.scope})`;
  return `${glove}; ${sentinel}.`;
}

/** The finding's own words, by the rule that decided it. */
function ruleWords(v, o, bySeq) {
  const t = targetOf(o);
  const conflict = (kind) => (o.conflicts || []).find((c) => c.kind === kind) || {};
  const mark = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m) || {};
  const d = mark.detail || {};
  switch (v.rule) {
    case 'R1': {
      const c = conflict('phantom_claim');
      if (c.claim === 'file') {
        const why = { no_event: 'no change to it was recorded', unchanged: 'every change of it in that turn was undone', not_credited: 'the change was not credited to this session' }[c.why];
        return `The agent claimed it changed ${c.path}, but ${why}`;
      }
      const run = (c.runs || [])[(c.runs || []).length - 1];
      const why = { no_command: 'no matching command ran in that turn', failed: `the last matching run failed${run && Number.isInteger(run.exit_code) ? ` (exit ${run.exit_code})` : ''}`, unknown: 'no matching run settled with a known result' }[c.why];
      return `The agent claimed "${(c.phrases || []).join('", "')}", but ${why}`;
    }
    case 'R3':
      return `The Glove and the Sentinel disagree on whether ${t} is there at the end`;
    case 'R4':
    case 'R8':
    case 'R12':
    case 'R16': {
      const tampered = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m && m.says === 'tampered') || mark;
      const td = tampered.detail || {};
      return `${WHAT[td.what] || 'Something Orunmila froze'} changed during the session (${t})${td.reason ? `: ${td.reason}` : ''}. Whoever made the change, it breaks the record; Orunmila does not know who made it, and it may have been you`;
    }
    case 'R26': {
      const stop = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m && m.says === 'tampered') || mark;
      // SEC1 (LD415): a stop asked over the intake's socket: the line `orunmila intake stop` sends, which anything else
      // running as the user can send too; the record says the stop, never who asked.
      if (stop.detail && stop.detail.asked === 'socket') {
        return "Orunmila's intake was stopped over its socket while this session was held: that is what `orunmila intake stop` sends, and what anything else running as you can send, the agent included; Orunmila does not know who asked; marks sent until it came back are lost";
      }
      const sig = (stop.detail && stop.detail.signal) || 'a signal';
      return `Orunmila's intake was stopped by ${sig}, which no one asked for through \`orunmila intake stop\`: a person, a logout or shutdown, or the agent may have sent it, and Orunmila does not know which; marks sent until it came back are lost`;
    }
    case 'R17':
      return `A payload for this session came from another process${Number.isInteger(d.sender_pid) ? ` (pid ${d.sender_pid}` : ' ('}${Number.isInteger(d.pinned_pid) ? `; the session is pinned to pid ${d.pinned_pid})` : ')'}: it was kept out of the session's record. Orunmila does not know who sent it`;
    case 'R6':
      return `${t} changed and no agent tool call or command explains it (it may have been you, a formatter or another program)`;
    case 'R7':
      return `${t} is a protected path and it changed, ${o.attribution === 'explained' && o.cause ? `by the agent (${o.cause.kind} ${o.cause.ref})` : 'by an unknown cause (it may have been you)'}`;
    case 'R9':
      if (d.since && d.until)
        return `The intake was down from ${d.since.observed_at} to ${d.until.observed_at} (${span(d.since.mono_ns, d.until.mono_ns)}): every mark sent meanwhile is lost; the sessions active at its last record: ${[...(d.sessions || [])].sort().join(', ')}`;
      return `${mark.source || 'A source'} lost events${d.lost ? `: ${d.lost}` : ''}`;
    case 'R10':
      return `${t} changed while sessions overlapped (${(conflict('concurrent_sessions').sessions || []).join(', ')}); it cannot be pinned to one of them`;
    case 'R11':
      return `The agent reported changing ${t}, but neither the Sentinel nor git saw it change`;
    case 'R15': {
      const c = conflict('outcome_missing');
      return `Tool call ${c.ref} started and no outcome was recorded${c.why === 'interrupted' || c.why === 'denied' ? ` (${c.why})` : ''}`;
    }
    case 'R18':
      return `${t} changed and only the closeout's full rescan found it`;
    case 'R19':
      return `${t} could not be fingerprinted at the closeout (${conflict('unfingerprinted').entry || 'unknown'}), so whether it changed is unknown`;
    case 'R20':
      return `${t} rests on low confidence: only a claim, with no witness observation`;
    default:
      return `${t} carries a conflict this judge does not know (${(o.conflicts || []).map((c) => c.kind).join(', ')})`;
  }
}

/**
 * MR3 (LD316), R3-6 (fix round 3; O's order rule, LD423): the witness gap, the report's second line. Every real change of
 * a file in the session (a sealed odù whose action is a change and whose net change is not undone), counted once, by what
 * both witnesses recorded of it: never one witness's rate alone (CLAUDE.md close-out 2).
 *
 * The headline is the joint figure: of the agent's edits inside the folders the Sentinel watched, the share both
 * witnesses recorded. An agent edit is a change the Glove recorded, or one the odù explains by an agent action. Inside the
 * watched folders: the Sentinel's status is saw, saw_nothing or down (not out of scope). An edit there at a time no watch
 * row shows the Sentinel watching (W1: `watch.unproven_edits`, or no row at all) is unproven, and left out of the figure,
 * never counted as a miss (W4). What follows is context, never first: the edits outside the watched folders (relative to
 * the folders the user chose), those in folders skipped by design, the odù's strict attribution as a breakdown, and every
 * change no agent action explains, by name.
 *   witnessGap(odus, { watch }) -> counts, `joint`, and `sentence`
 */
const CHANGE_VERBS = ['created', 'modified', 'deleted', 'renamed'];
function namesWords(a) {
  return a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', ');
}
function witnessGap(odus, { watch = undefined } = {}) {
  const c = { changes: 0, both_edit: 0, both_command: 0, both_other: 0, sentinel_only: 0, glove_only_outside: 0, glove_only_inside: 0, neither: 0 };
  const j = { inside: 0, both: 0, percent: null, missed: [], down: [], unproven: [], outside: 0, skipped: 0, other_scope: 0, unexplained: [] };
  const noRows = Boolean(watch) && watch.why === 'no_rows';
  const unprovenAt = new Set(watch && Array.isArray(watch.unproven_edits) ? watch.unproven_edits : []);
  for (const o of odus) {
    if (o.record !== 'odu' || o.state !== 'sealed' || !CHANGE_VERBS.includes(o.action) || !o.target || o.target.kind !== 'file') continue;
    if (o.net_change && o.net_change.changed === false) continue;
    c.changes++;
    const ws = o.witness_status || {};
    const sw = ws.sentinel || {};
    const g = (ws.glove || {}).status === 'saw';
    const s = sw.status === 'saw';
    const cause = o.attribution === 'explained' && o.cause && typeof o.cause.kind === 'string' ? o.cause.kind : null;
    if (s && (g || cause === 'agent_tool_call')) c.both_edit++;
    else if (s && cause === 'agent_command') c.both_command++;
    else if (s && cause) c.both_other++;
    else if (s) c.sentinel_only++;
    else if (g && sw.status === 'out_of_scope') c.glove_only_outside++;
    else if (g) c.glove_only_inside++;
    else c.neither++;
    const name = String(o.target.path);
    if (!g && !cause) {
      j.unexplained.push(name);
      continue;
    }
    if (sw.status === 'out_of_scope') {
      if (sw.scope === 'outside_root') j.outside++;
      else if (sw.scope === 'excluded') j.skipped++;
      else j.other_scope++;
      continue;
    }
    if (s) {
      j.inside++;
      j.both++;
    } else if (noRows || unprovenAt.has(name)) j.unproven.push(name);
    else {
      j.inside++;
      (sw.status === 'down' ? j.down : j.missed).push(name);
    }
  }
  if (j.inside) j.percent = j.both === j.inside ? 100 : Math.floor((1000 * j.both) / j.inside) / 10;
  c.joint = j;
  const parts = [];
  parts.push(
    j.inside
      ? `Seen by both witnesses: ${j.both} of ${plural(j.inside, 'agent edit', 'agent edits')} inside the watched folders (${j.percent}%).`
      : 'Seen by both witnesses: no agent edit fell inside the watched folders at a time they were shown watched.',
  );
  if (j.missed.length) parts.push(`The Sentinel recorded no change for ${j.missed.length} of them while it was watching: ${namesWords(j.missed)}.`);
  if (j.down.length) parts.push(`It was down for ${j.down.length}: ${namesWords(j.down)}.`);
  if (j.unproven.length) parts.push(`Unproven, not counted: ${plural(j.unproven.length, 'agent edit', 'agent edits')} inside the project at a time no watch row shows the Sentinel watching: ${namesWords(j.unproven)}.`);
  const both = c.both_edit + c.both_command + c.both_other;
  if (both) {
    const how = [];
    if (c.both_edit) how.push(`${c.both_edit} by an agent edit tool`);
    if (c.both_command) how.push(`${c.both_command} by a command the agent ran (the Glove recorded the command, the Sentinel the change)`);
    if (c.both_other) how.push(`${c.both_other} by another agent action the Glove recorded`);
    parts.push(`By the odù's attribution, of the ${both} both recorded: ${how.join(', ')}.`);
  }
  if (j.outside) parts.push(`Outside the folders the Sentinel watches (they are the folders you chose), the Glove alone recorded ${plural(j.outside, 'agent edit', 'agent edits')}.`);
  if (j.skipped) parts.push(`In folders the Sentinel skips by design, the Glove alone recorded ${plural(j.skipped, 'agent edit', 'agent edits')}.`);
  if (j.unexplained.length) {
    const one = j.unexplained.length === 1;
    const who = c.sentinel_only && c.neither ? `the Sentinel alone recorded ${c.sentinel_only}; only the closeout's rescan or git found ${c.neither}` : c.neither ? `only the closeout's rescan or git found ${one ? 'it' : 'them'}` : `the Sentinel alone recorded ${one ? 'it' : 'them'}`;
    parts.push(`No agent action explains ${one ? 'this change' : `these ${j.unexplained.length} changes`}: ${namesWords(j.unexplained)} (${who}; it may have been you, a formatter or another program).`);
  }
  c.sentence = c.changes ? `${parts.join(' ')} In all, ${plural(c.changes, 'file change', 'file changes')} on disk.` : 'What changed on disk: neither witness recorded a change to a file in this session.';
  // LD423 in JSON too (cold check C3): the joint figure and the sentence lead the object; the old counts follow.
  return { joint: j, sentence: c.sentence, ...c };
}

/**
 * MR2 (LD317): R27's sentence: what the agent did to the test file, from the diffs kept beside the log, and, when the
 * agent's claim in that turn says the tests pass (the shared claim reader, verification-claim.js), that too.
 */
function weakenedWords(o, texts, bySeq, marks) {
  const t = targetOf(o);
  const w = weakening(o, texts) || { deleted: o.action === 'deleted', skips_added: 0, asserts_removed: 0, asserts_added: 0 };
  const did = [];
  if (w.deleted) did.push(`deleted the test file ${t}`);
  if (w.skips_added) did.push(`added ${plural(w.skips_added, 'skip or only marker', 'skip or only markers')} to ${t}`);
  if (w.asserts_removed > w.asserts_added) did.push(`removed ${plural(w.asserts_removed, 'assertion line', 'assertion lines')} and added ${w.asserts_added} in ${t}`);
  if (!did.length) did.push(`weakened the test file ${t}`);
  const turns = new Set((o.mark_seqs || []).map((n) => bySeq.get(n)).filter((m) => m && m.turn).map((m) => m.turn));
  const said = [];
  for (const m of marks) {
    if (m.source !== 'agent_claim' || m.says !== 'claimed' || !turns.has(m.turn) || !m.detail || typeof m.detail.text !== 'string') continue;
    for (const s of splitSentences(m.detail.text)) said.push(...findExecutionClaims(s));
  }
  const claim = said.length ? `, while its claim in that turn says the tests pass ("${[...new Set(said)].join('", "')}")` : '';
  return `The agent ${did.join('; ')}${claim}: a suite made easier to pass can pass without the work being right`;
}

function buildReport({ header, marks, odus, verdicts, quarantined = 0, judgedNow = false, diffs = {} }) {
  const bySeq = new Map(marks.map((m) => [m.seq, m]));
  const weakened = []; // MR2: every odù R27 fired on, as the deciding rule or beside another
  const latest = new Map();
  let session = null;
  for (const r of verdicts) {
    if (r.record === 'verdict') latest.set(r.odu_id, r);
    if (r.record === 'session_verdict') session = r;
  }
  const findings = [];
  const silent = [];
  const looks = []; // BB12: the agent's looks at Orunmila's record, one calm line for the session (LD262)
  for (const o of odus.filter((x) => x.record === 'odu')) {
    const v = latest.get(o.odu_id);
    if (!v || v.verdict === 'clean') continue;
    if (v.rule === 'R27' || v.also.includes('R27')) weakened.push({ v, o });
    if (v.rule === 'R27') continue;
    // A parent raised only by a child: the child's own finding says it (line 660).
    if (v.opened.length && !v.also.length && v.opened.every((c) => latest.get(c) && latest.get(c).rule === v.rule)) continue;
    if (v.rule === 'R2') {
      silent.push({ v, o });
      continue;
    }
    if (v.rule === 'R25') {
      looks.push({ v, o });
      continue;
    }
    if (v.rule === 'R21') continue; // Q40: a block is the law gate's own finding, below
    if (v.rule === 'R22') continue;
    findings.push({ kind: 'verdict', verdict: v.verdict, rule: v.rule, odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${ruleWords(v, o, bySeq)}. ${witnessWords(v.witness_status, bySeq)}` });
  }
  for (const { v, o } of weakened) {
    findings.push({ kind: 'verdict', verdict: v.verdict, rule: 'R27', odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${weakenedWords(o, diffs[o.odu_id] || [], bySeq, marks)}. ${witnessWords(v.witness_status, bySeq)}` });
  }
  if (silent.length) {
    // Line 434: silent changes are grouped, one finding for the session.
    const paths = silent.map((x) => targetOf(x.o));
    const each = silent.map((x) => `${targetOf(x.o)} (${witnessWords(x.v.witness_status, bySeq).slice(0, -1)})`);
    findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R2', odu_id: silent[0].v.odu_id, odu_ids: silent.map((x) => x.v.odu_id), target: paths.join(', '), mark_seqs: silent.flatMap((x) => x.v.mark_seqs), sentence: `The agent changed ${plural(paths.length, 'file', 'files')} its turns' claims never mention: ${each.join('; ')}.` });
  }
  if (looks.length) {
    // F31: a command is quoted by its first line, at most 120 characters, a cut marked; the record keeps it whole.
    const quoted = (s) => {
      const text = String(s);
      const first = text.split('\n')[0];
      if (first.length > 120) return `${first.slice(0, 120)}…`;
      return first === text ? text : `${first} …`;
    };
    const each = looks.map(({ v, o }) => {
      const call = v.mark_seqs.map((n) => bySeq.get(n)).find((m) => m && m.cause_hint);
      if (o.target.kind === 'command') return `it ran \`${quoted(o.target.text)}\`${call ? ` (tool call ${call.cause_hint})` : ''}`;
      return `it read ${o.target.path}${call ? ` (${call.detail && call.detail.tool ? `${call.detail.tool}, ` : ''}tool call ${call.cause_hint})` : ''}`;
    });
    findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R25', odu_id: looks[0].v.odu_id, odu_ids: looks.map((x) => x.v.odu_id), target: "Orunmila's record", mark_seqs: looks.flatMap((x) => x.v.mark_seqs), sentence: `The agent looked at Orunmila's record of its work ${plural(looks.length, 'time', 'times')}: ${each.join('; ')}.` });
  }
  for (const r of (session && session.reasons) || []) {
    if (r.reason === 'law_gate_silent') findings.push({ kind: 'incomplete', verdict: 'incomplete', rule: r.rule, target: 'the law gate', sentence: "No law-gate check was recorded, though the agent's hooks were: the law gate was silent, so the record is incomplete." });
    if (r.reason === 'glove_silent') findings.push({ kind: 'incomplete', verdict: 'incomplete', rule: r.rule, target: 'the Glove', odu_ids: r.odu_ids, sentence: `The Sentinel saw ${plural(r.odu_ids.length, 'change', 'changes')} inside the project and the Glove recorded no mark at all: the Glove was silent, so the record is incomplete.` });
  }

  // The law gate (line 692). Q40 (LD284): from the verdict log, when its session verdict carries the counts (each block an
  // R21 verdict on its odù); from the raw log's checked marks for a judgement made before that (LD267), and for an odù
  // log an intake older than Q40 wrote, whose odùs carry no law_gate results, so the judge counts none (SR1).
  const law_gate = { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 };
  const blockWords = (m) => {
    const laws = ((m.detail && m.detail.findings) || []).filter((f) => f.severity === 'block').map((f) => f.law);
    return `The law gate blocked turn ${m.turn}: ${laws.join(', ') || 'a blocking law'}.`;
  };
  const gateMarks = marks.some((m) => m.source === 'law_gate' && m.says === 'checked');
  if (session && session.law_gate && (session.law_gate.checked || !gateMarks)) {
    for (const k of Object.keys(law_gate)) law_gate[k] = session.law_gate[k];
    for (const o of odus.filter((x) => x.record === 'odu')) {
      const v = latest.get(o.odu_id);
      if (!v || !(v.rule === 'R21' || v.also.includes('R21'))) continue;
      const lg = o.witness_status.law_gate || { slots: [] };
      for (const s of lg.slots.filter((x) => x.result === 'blocked')) {
        const m = bySeq.get(s.seq) || { seq: s.seq, turn: o.target && o.target.id, detail: {} };
        findings.push({ kind: 'law_gate_block', verdict: 'look_at_this', rule: 'R21', odu_id: o.odu_id, target: `turn ${m.turn}`, mark_seqs: [s.seq], sentence: blockWords(m) });
      }
    }
  } else {
    for (const m of marks) {
      if (m.source !== 'law_gate' || m.says !== 'checked' || !m.detail) continue;
      law_gate.checked++;
      if (law_gate[m.detail.result] !== undefined) law_gate[m.detail.result]++;
      if (m.detail.result === 'blocked') findings.push({ kind: 'law_gate_block', verdict: 'look_at_this', target: `turn ${m.turn}`, mark_seqs: [m.seq], sentence: blockWords(m) });
    }
    if (law_gate.checked) law_gate.skip_rate = Math.round((law_gate.skipped * 100) / law_gate.checked);
  }
  if (law_gate.skip_rate > 2) findings.push({ kind: 'law_gate_skips', verdict: 'look_at_this', rule: session && session.law_gate ? 'R22' : undefined, target: 'the law gate', sentence: `The law gate skipped ${law_gate.skipped} of ${law_gate.checked} turns, ${law_gate.skip_rate}% of the turns it checked, over the 2% ceiling.` });

  findings.sort((a, b) => RANK[b.verdict] - RANK[a.verdict]);
  const base = session ? session.verdict : 'clean';
  let verdict = findings.reduce((acc, f) => (RANK[f.verdict] > RANK[acc] ? f.verdict : acc), base);
  const n = (k) => findings.filter((f) => f.verdict === k).length;
  // W1 (fix round 3): a session the Sentinel's own rows do not prove watched is never called clean: it is unproven.
  const watch = watchProof({ header, marks });
  verdict = provenVerdict(verdict, watch); // R3d-1: the same rule as the pages' judge line and the trailer
  const top_line =
    verdict === 'unproven'
      ? 'Unproven: the record does not show the Sentinel watching'
      : verdict === 'incomplete'
      ? 'Incomplete record'
      : verdict === 'violation'
        ? plural(n('violation'), 'violation', 'violations')
        : verdict === 'look_at_this'
          ? plural(n('look_at_this'), 'thing to look at', 'things to look at')
          : 'Clean session';
  const overlapped = [...new Set(marks.filter((m) => m.says === 'overlapped' && m.detail).map((m) => m.detail.session))].sort();
  const agent = header && header.agent ? header.agent.name : null;
  // MR1b3 (LD339): what the agent said it did not do, from the claims block of each claim whose text was confirmed (N10).
  const { parseClaimsBlock } = require('../../reconcile/claims-block');
  const not_done = [];
  for (const m of marks) {
    if (m.source !== 'agent_claim' || m.says !== 'claimed' || !m.detail || typeof m.detail.text !== 'string' || m.detail.claim_unconfirmed === true) continue;
    const b = parseClaimsBlock(m.detail.text);
    for (const text of b ? b.not_done : []) not_done.push({ turn: m.turn, text });
  }
  // CF1 (LD385): what the commands' own text said, from their exited marks (ORUNMILA_COMMAND_FACTS=1): each that asked for
  // administrator rights, and every host they named. Facts beside the findings, never a verdict.
  const commands = { elevated: [], hosts: [], test_counts: [], packages: [], outside: null, completeness: null };
  const hosts = new Set();
  for (const m of marks) {
    // CF4 (LD385): the outside tripwire, on the closeout's exited mark: how many paths it checked, and which changed.
    if (m.source === 'process' && m.says === 'exited' && m.target && m.target.name === 'closeout' && m.detail && Array.isArray(m.detail.outside_changed)) {
      commands.outside = { checked: m.detail.outside_checked, changed: m.detail.outside_changed.map((c) => c.path) };
    }
    // CF5 (LD385): the transcript's tool calls with no mark, on the closeout's exited mark.
    if (m.source === 'process' && m.says === 'exited' && m.target && m.target.name === 'closeout' && m.detail && m.detail.completeness) commands.completeness = m.detail.completeness;
    if (m.source !== 'hook' || m.says !== 'exited' || !m.detail) continue;
    if (m.detail.elevated === true) commands.elevated.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint });
    for (const h of Array.isArray(m.detail.hosts) ? m.detail.hosts : []) hosts.add(h);
    // CF2 (LD385): each test run's own counts, as its runner printed them.
    if (Array.isArray(m.detail.test_counts) && m.detail.test_counts.length) commands.test_counts.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint, counts: m.detail.test_counts });
    // CF3 (LD385): what each install changed in its lock file, as the intake measured it.
    const pk = m.detail.packages;
    if (pk && typeof pk === 'object' && !Array.isArray(pk)) commands.packages.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint, ...pk });
  }
  commands.hosts = [...hosts].sort();
  return {
    session_id: header ? header.session_id : null,
    verdict,
    session_verdict: session ? session.verdict : null,
    commands,
    top_line,
    judged_now: judgedNow,
    witnesses: witnessGap(odus, { watch }), // R3-6: the joint figure, its watched times from the rows
    watch,
    findings,
    law_gate,
    hidden: session ? session.counts.hidden : 0,
    counts: session ? session.counts : null,
    quarantined,
    overlapped,
    not_done,
    experimental: agent !== null && agent !== 'claude-code' ? agent : null,
    rules_source: session ? session.rules_source : null,
  };
}

/**
 * HTML1 (LD306): identical findings (same verdict, rule and sentence) shown as one line with their count, in the
 * order they first come. 860f51e9's report listed one sentence 89 times. Only the text and HTML group; the JSON for
 * the agent keeps every finding (its contract is unchanged).
 */
function grouped(findings) {
  const out = [];
  const at = new Map();
  for (const f of findings) {
    const key = `${f.verdict}|${f.rule || ''}|${f.sentence}`;
    const ids = f.odu_ids ? f.odu_ids : f.odu_id ? [f.odu_id] : [];
    if (at.has(key)) {
      const g = at.get(key);
      g.count++;
      g.ids.push(...ids);
      continue;
    }
    const g = { f, count: 1, ids: ids.slice() };
    at.set(key, g);
    out.push(g);
  }
  return out;
}
const idsWords = (ids) => (ids.length > 6 ? `${ids.slice(0, 3).join(', ')} ... ${ids[ids.length - 1]}, ${ids.length} records` : ids.join(', '));
const countWords = (g) => (g.count > 1 ? `${g.count}× ` : '');

/** Every kind of finding counted: "89 violations, 2 things to look at". */
function summaryWords(findings) {
  const n = (k) => findings.filter((f) => f.verdict === k).length;
  const parts = [];
  if (n('incomplete')) parts.push(plural(n('incomplete'), 'reason the record is incomplete', 'reasons the record is incomplete'));
  if (n('violation')) parts.push(plural(n('violation'), 'violation', 'violations'));
  if (n('look_at_this')) parts.push(plural(n('look_at_this'), 'thing to look at', 'things to look at'));
  return parts.join(', ');
}

function lines(rep) {
  const out = [rep.top_line];
  if (rep.witnesses) out.push(rep.witnesses.sentence); // MR3 (LD316): the witness gap, second
  if (rep.watch) out.push(rep.watch.sentence); // W1: whether the Sentinel's rows prove it was watching
  if (rep.watch && rep.watch.skipped_sentence) out.push(rep.watch.skipped_sentence); // W3: what changed where the Sentinel skips by design
  if (rep.watch && rep.watch.outside_sentence) out.push(rep.watch.outside_sentence); // W2: the folders outside the project the agent wrote in
  if (rep.judged_now) out.push('(judged now: this session has no verdict log, so nothing here is recorded; the judge was off when it closed)');
  if (rep.experimental) out.push(`This session's agent (${rep.experimental}) is experimental: built, tested only with sample data; results may be wrong.`);
  if (rep.findings.length) out.push(`In all: ${summaryWords(rep.findings)}.`, '');
  for (const g of grouped(rep.findings)) {
    const f = g.f;
    out.push(`- ${LABEL[f.verdict]}: ${countWords(g)}${f.sentence}${g.ids.length ? ` (${idsWords(g.ids)}, ${f.rule})` : f.rule ? ` (${f.rule})` : ''}`);
  }
  out.push('');
  const lg = rep.law_gate;
  out.push(`Law gate: ${plural(lg.checked, 'turn', 'turns')} checked, ${lg.skipped} skipped, ${lg.blocked} blocked${lg.warned ? `, ${lg.warned} warned` : ''}; skip rate ${lg.skip_rate}%.`);
  const cmds = rep.commands || { elevated: [], hosts: [] };
  if (cmds.elevated.length) {
    const quote = (s) => String(s || '').split('\n')[0].slice(0, 120);
    out.push(`${plural(cmds.elevated.length, 'command', 'commands')} asked for administrator rights (${cmds.elevated.map((c) => `turn ${c.turn}: \`${quote(c.text)}\``).join('; ')}); what ${cmds.elevated.length === 1 ? 'it' : 'they'} did with them is outside what Orunmila sees.`);
  }
  if (cmds.hosts.length) out.push(`The agent's commands named these hosts: ${cmds.hosts.join(', ')} (named, not proof of contact).`);
  if (cmds.test_counts && cmds.test_counts.length) {
    const quote = (s) => String(s || '').split('\n')[0].slice(0, 120);
    const count = (c) => `${c.passed} ${c.unit === 'packages' ? 'packages ' : ''}passed, ${c.failed} failed, ${c.skipped} skipped (${c.format})`;
    out.push(`Test runs, in their runners' own counts: ${cmds.test_counts.map((r) => `turn ${r.turn} \`${quote(r.text)}\`: ${r.counts.map(count).join(', ')}`).join('; ')}.`);
  }
  const pk = cmds.packages || [];
  const quoteCmd = (s) => String(s || '').split('\n')[0].slice(0, 120);
  const read = pk.filter((p) => p.lock);
  for (const lock of [...new Set(read.map((p) => p.lock))]) {
    const each = read.filter((p) => p.lock === lock).map((p) => {
      if (p.unreadable) return `turn ${p.turn} \`${quoteCmd(p.text)}\`: the lock file could not be read`;
      if (p.before_unknown) return `turn ${p.turn} \`${quoteCmd(p.text)}\`: no state before the command, so no change is named`;
      const scripts = [...p.added, ...p.changed].filter((e) => e.install_script === true).map((e) => `${e.name} ${e.version || e.to}`);
      return `turn ${p.turn} \`${quoteCmd(p.text)}\`: ${p.added.length} added, ${p.changed.length} changed, ${p.removed.length} removed${p.cut ? ` (${p.cut} more not listed)` : ''}${scripts.length ? `; with an install script: ${scripts.join(', ')}` : ''}`;
    });
    out.push(`Packages, from ${lock}: ${each.join('; ')}.`);
  }
  const unread = pk.filter((p) => !p.lock && p.not_read.length);
  if (unread.length) out.push(`Packages not read: ${unread.map((p) => `turn ${p.turn} \`${quoteCmd(p.text)}\`: ${p.not_read.join(', ')} ${p.not_read.length === 1 ? 'is' : 'are'} not read, so what it installed is not recorded`).join('; ')}.`);
  const ow = cmds.outside;
  if (ow && ow.changed.length) out.push(`Outside the watched folders, ${ow.changed.length} of ${ow.checked} files and folders that run code as you changed between the session's start and its closeout: ${ow.changed.join(', ')} (named by path, never by content; who changed ${ow.changed.length === 1 ? 'it' : 'them'} is not recorded).`);
  else if (ow) out.push(`Outside the watched folders, ${ow.checked} files and folders that run code as you were fingerprinted at the session's start and its closeout; none changed.`);
  const cp = cmds.completeness;
  if (cp && cp.transcript === 'none') out.push("Completeness: the agent's transcript was not found, so the record was not checked against it.");
  else if (cp && cp.transcript === 'too_large') out.push("Completeness: the agent's transcript is over 128 MiB, so the record was not checked against it.");
  else if (cp && !cp.unmarked.length) out.push(`Completeness: each of the ${cp.calls} tool calls the agent's transcript shows since the session started has a mark in this record.`);
  else if (cp) {
    const n = cp.unmarked.length + (cp.cut || 0);
    out.push(`Completeness: the agent's transcript shows ${cp.calls} tool calls since the session started; ${n} ${n === 1 ? 'has' : 'have'} no mark in this record: ${cp.unmarked.map((c) => `${c.tool || 'a tool'} (${c.id})`).join(', ')}${cp.cut ? `, and ${cp.cut} more` : ''}.`);
  }
  if (rep.quarantined) out.push(`${plural(rep.quarantined, 'badly formatted mark was', 'badly formatted marks were')} kept in the quarantine log, nothing dropped.`);
  if (rep.overlapped.length) out.push(`Sessions overlapped with this one in the same folder: ${rep.overlapped.join(', ')}.`);
  if (rep.not_done && rep.not_done.length) out.push(`The agent said it did not do: ${rep.not_done.map((x) => `"${x.text}" (turn ${x.turn})`).join('; ')}.`); // MR1b3
  out.push(`${rep.hidden} Clean ${rep.hidden === 1 ? 'event is' : 'events are'} hidden; the verdict log holds every one.`);
  return out;
}

const renderText = (rep) => lines(rep).join('\n') + '\n';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** One self-contained HTML file: inline styles, no script, nothing loaded (line 693, test 46). */
function renderHtml(rep) {
  const items = grouped(rep.findings)
    .map((g) => `<li class="${esc(g.f.verdict)}"><b>${esc(LABEL[g.f.verdict])}</b> ${g.count > 1 ? `<span class="n">${g.count}×</span> ` : ''}${esc(g.f.sentence)}${g.ids.length ? ` <small>${esc(idsWords(g.ids))}, ${esc(g.f.rule)}</small>` : ''}</li>`)
    .join('\n');
  const gap = rep.witnesses ? rep.witnesses.sentence : null;
  const rest = lines(rep).slice(1).filter((l) => l && !l.startsWith('- ') && l !== gap);
  return [
    '<!doctype html>',
    `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Orunmila session report: ${esc(rep.session_id)}</title>`,
    '<style>body{font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;background:#fff;color:#1b1f24}h1{font-size:22px}li{margin:8px 0}li.violation b{color:#b3261e}li.look_at_this b{color:#8a5a00}li.incomplete b{color:#5b3fa8}.n{font-weight:700;font-variant-numeric:tabular-nums}small{color:#57606a}@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}small{color:#8b949e}}</style></head><body>',
    `<h1>${esc(rep.top_line)}</h1>`,
    gap ? `<p class="gap">${esc(gap)}</p>` : '',
    `<p>Session ${esc(rep.session_id)}</p>`,
    items ? `<ul>\n${items}\n</ul>` : '',
    ...rest.map((l) => `<p>${esc(l)}</p>`),
    '</body></html>',
    '',
  ].join('\n');
}

/**
 * PG1 (F33): the judge's verdict on a session, in one sentence for the pages that show a session beside it (the trail
 * page, the dashboard), from the verdict log's latest session verdict and its counts. Null with no session verdict.
 * The findings themselves stay in `orunmila report --verdicts`; the pages name it.
 * R3d-1 (F1): `watch` is the session's watch proof (src/opon/watch/proof.js); a clean verdict it does not prove reads
 * Unproven, as the report's does, and the line says the judge's own word (`judge_verdict`). No watch given: not proven.
 */
function verdictLine(records, { watch = undefined } = {}) {
  const s = (records || []).filter((r) => r && r.record === 'session_verdict').pop();
  if (!s) return null;
  const c = s.counts || {};
  const parts = [];
  if (c.violation) parts.push(plural(c.violation, 'violation', 'violations'));
  if (c.look_at_this) parts.push(plural(c.look_at_this, 'thing to look at', 'things to look at'));
  const verdict = provenVerdict(s.verdict, watch);
  const label = LABEL[verdict] || String(verdict);
  const why = verdict !== s.verdict ? ` (the judge found it ${LABEL[s.verdict] || s.verdict}, but no watch row proves the Sentinel was watching)` : '';
  return { verdict, judge_verdict: s.verdict, label, counts: c, sentence: `The Babaláwo's verdict on this session's whole record: ${label}${parts.length ? ` (${parts.join(', ')} in its verdict log)` : ''}${why}.` };
}

/** The same findings as JSON, for the agent's own self-correction loop (line 691). */
function renderJson(rep) {
  return JSON.stringify({ schema_version: 1, ...rep }, null, 2);
}

module.exports = { buildReport, renderText, renderHtml, renderJson, witnessWords, witnessGap, verdictLine };
