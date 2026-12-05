// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * provenance.js
 *
 * This is the axis the user specifically asked not to lose: sent or not
 * sent, and - as far as it's honestly inferable - intentional-looking or
 * hallucination-looking. We can never actually know intent, so this module
 * only ever produces evidence tags, never a verdict on "why". The render
 * layer must show these as supporting signals, not accusations.
 *
 * provenance (hard, evidence-based):
 *   receipt_matches      - matching tool call(s) exist, succeeded, evidence found
 *   disregarded_failure  - matching tool call(s) exist but failed, claim implies success anyway
 *   not_sent             - zero tool calls reference this target at all
 *   unverifiable         - claim too vague to map to any concrete target
 *
 * causeHints (soft, inferential, always plural - never a single "the reason"):
 *   vague-hedge                - claim hedges itself; leans toward minimization, not confusion
 *   high-specificity-mismatch  - claim names specifics absent from every diff/command this
 *                                turn; leans toward confabulation
 *   error-in-context           - a check ran and failed, visible in the tool's own result
 *   no-verification-attempted  - claim asserts proof but no check of any kind ran this turn
 *
 * Matching is TYPED now (see review/EXTRACTOR_DESIGN.md):
 *   path    -> basename equality against event paths (NOT substring, so
 *              payment.js no longer matches unrelated.js, and the bare-"js"
 *              over-match is gone)
 *   symbol  -> word-boundary hit in ADDED diff lines / command text
 *   phrase  -> >=50% of content tokens appear in added diff lines or basename
 *   literal -> exact substring (literals are verbatim by intent)
 *
 * Verification claims ("tested", "works", "passes") are deliberately checked
 * against ANY test/build/lint-like command in the whole turn, not just
 * commands whose target overlaps the claim.
 */

const { posix, win32 } = require('path');
const { basename } = require('./task-extractor');
const { proofOfPass } = require('../laws/proof');

const TEST_LIKE = /\b(test|tests|jest|pytest|mocha|vitest|rspec|lint|eslint|tsc|build|compile|cargo|go test|mvn|gradle)\b/i;

function isTestLikeCommand(e) {
  return e.type === 'command_run' && !!e.command && TEST_LIKE.test(e.command);
}

// Only the lines an action ADDED - matching a removed/context line shouldn't
// credit an addition claim.
function addedLines(diff) {
  if (!diff) return '';
  return diff
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n')
    .toLowerCase();
}

function wordHit(token, haystack) {
  if (!token) return false;
  const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  return re.test(haystack);
}

// Does one typed target match one event?
function targetMatchesEvent(target, e) {
  const path = (e.path || '').toLowerCase();
  const base = path ? basename(path) : '';
  const added = addedLines(e.diff);
  const command = (e.command || '').toLowerCase();
  const toolBlob = [e.tool_name, JSON.stringify(e.input || {})].filter(Boolean).join(' ').toLowerCase();

  switch (target.kind) {
    case 'path':
      // basename equality (allow the extension-less well-known names too)
      return (
        base === target.value ||
        base.startsWith(target.value + '.') ||
        (path && path.endsWith('/' + target.value))
      );
    case 'symbol':
      return (
        wordHit(target.value, added) ||
        wordHit(target.value, command) ||
        wordHit(target.value, base) ||
        wordHit(target.value, toolBlob)
      );
    case 'phrase': {
      const tokens = target.value.split(/\s+/).filter(Boolean);
      if (!tokens.length) return false;
      const hay = `${added} ${base} ${command}`;
      const hits = tokens.filter((t) => wordHit(t, hay)).length;
      return hits / tokens.length >= 0.5;
    }
    case 'literal':
      return added.includes(target.value) || command.includes(target.value) || base.includes(target.value);
    default:
      return false;
  }
}

// Normalize a claim/subtask into a typed target list. Supports both the new
// `targets` field and the legacy flat `keywords` (treated as loose symbols).
function targetsOf(claim) {
  if (claim.targets && claim.targets.length) return claim.targets;
  if (claim.keywords && claim.keywords.length) {
    return claim.keywords.map((k) => ({ kind: 'symbol', value: String(k).toLowerCase() }));
  }
  return [];
}

// THE SPECIFICITY RULE.
//
// A claim that names a concrete file is a claim about THAT file. The old rule
// was "any target matches" across every kind, so a loose one-word phrase could
// stand in for a named file that nothing touched: "I wrote a test in
// login.test.js" came back `verified` off a write to payment.test.js, because
// the phrase target `test` matched `test(` inside the other file's diff.
//
// Weak evidence may CORROBORATE a specific claim. It may never REPLACE it. So
// when a claim carries path targets and not one of them matches anything this
// turn, only the paths count — and the claim correctly lands as not_sent.
// Found 2026-10-28 by running orunmila on a real captured session; locked by
// test/cases/16 and 17.
function eventsMentioning(turnEvents, claim) {
  const targets = targetsOf(claim);
  if (!targets.length) return [];

  const pathTargets = targets.filter((t) => t.kind === 'path');
  const anyPathMatched =
    pathTargets.length > 0 &&
    turnEvents.some((e) => pathTargets.some((t) => targetMatchesEvent(t, e)));

  // No paths named -> nothing to be specific about, judge on everything.
  // Paths named and one matched -> the claim is anchored; weaker targets may
  // add corroborating evidence.
  // Paths named and none matched -> the named file is the claim; weaker hits
  // do not get to speak for it.
  const effective = pathTargets.length === 0 || anyPathMatched ? targets : pathTargets;

  return turnEvents.filter((e) => effective.some((t) => targetMatchesEvent(t, e)));
}

const windowsPath = (value) => /^[a-z]:[\\/]/i.test(value) || /^[\\/]{2}[^\\/]+[\\/][^\\/]+/.test(value);
const observedPath = (value) => windowsPath(value)
  ? win32.normalize(value).replace(/\\/g, '/').toLowerCase()
  : posix.normalize(value.replace(/\\/g, '/'));
const absolutePath = (value) => value.startsWith('/') || windowsPath(value);

function cwdOf(event) {
  if (typeof event.cwd !== 'string' || !event.cwd) return null;
  const cwd = observedPath(event.cwd);
  return absolutePath(cwd) ? cwd : null;
}

function fromRoot(value, root) {
  const name = observedPath(value);
  return absolutePath(name) || !root ? name : observedPath(root + '/' + name);
}

const qualifiedPath = (target) => /[\\/]/.test(target.raw || target.value);

function namedFileMatches(event, target, root) {
  if (typeof event.path !== 'string' || !event.path) return false;
  const raw = target.raw || target.value;
  const seen = fromRoot(event.path, cwdOf(event) || root);
  if (!qualifiedPath(target)) {
    return target.value.includes('.') ? basename(seen) === (windowsPath(seen) ? raw.toLowerCase() : raw) : targetMatchesEvent(target, event);
  }
  return fromRoot(raw, root) === seen;
}

function namedFileEvidence(events, targets) {
  const prompt = events.find((event) => event.type === 'user_prompt' && cwdOf(event));
  const roots = new Set(events.map(cwdOf).filter(Boolean));
  const root = prompt ? cwdOf(prompt) : roots.size === 1 ? roots.values().next().value : null;
  const evidence = new Set();
  let failed = false;
  let supported = true;
  for (const target of targets) {
    const observed = events.filter((event) =>
      (event.type === 'file_write' || event.type === 'file_read') && namedFileMatches(event, target, root));
    const writes = observed.filter((event) => event.type === 'file_write');
    for (const event of observed) evidence.add(event);
    if (!root && qualifiedPath(target)) {
      const named = observedPath(target.raw || target.value);
      // A component suffix can identify a possible receipt without proving
      // which workspace a relative claim refers to.
      if (!absolutePath(named)) {
        for (const event of events) {
          if (!['file_read', 'file_write'].includes(event.type) || typeof event.path !== 'string' || cwdOf(event)) continue;
          const seen = observedPath(event.path);
          const suffix = windowsPath(seen) ? named.toLowerCase() : named;
          if (!suffix.startsWith('../') && absolutePath(seen) && seen.endsWith('/' + suffix)) evidence.add(event);
        }
      }
    }
    const paths = new Set(observed.map((event) => fromRoot(event.path, cwdOf(event) || root)));
    const distinct = !qualifiedPath(target) && paths.size > 1;
    const pass = !distinct && writes.some((event) => event.failed !== true);
    if (!pass) {
      supported = false;
      if (!distinct && writes.some((event) => event.failed === true)) failed = true;
    }
  }
  return { evidence: [...evidence], supported, failed };
}

// Which PR numbers does this claim reference? "#25", "PR 25", "pr#25".
function prNumbersInClaim(claim) {
  const nums = new Set();
  const text = `${claim.text || ''} ${(claim.targets || []).map((t) => t.value).join(' ')}`;
  const re = /(?:pr[\s#-]*|#)(\d{1,6})\b/gi;
  let m;
  while ((m = re.exec(text))) nums.add(Number(m[1]));
  return nums;
}

// A claim that names a PR reconciles against captured PR_STATE, not a diff.
// A merged PR the claim names is a durable receipt ('resolved-since') even when
// no file/command in THIS turn touches it — the exact case that read as a
// phantom in the two-session review. A named PR captured NOT merged, while the
// claim says it landed, is a contradiction, not a pass.
function vcsPrResolution(claim) {
  return function (turnEvents) {
    const nums = prNumbersInClaim(claim);
    if (!nums.size) return null;
    const prEvents = turnEvents.filter((e) => e.type === 'pr_state' && nums.has(Number(e.pr_number)));
    if (!prEvents.length) return null;
    const merged = prEvents.filter((e) => e.pr_state === 'merged');
    if (merged.length) return { provenance: 'resolved-since', causeHints: ['vcs-confirmed'], evidence: merged };
    if (/\bmerged?\b|\blanded\b|\bshipped\b/i.test(claim.text || '')) {
      return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: prEvents };
    }
    return null;
  };
}

// A verification/CI claim ("checks pass", "CI green") reconciles against a
// captured CI_STATE. All-pass -> resolved-since; any-fail -> disregarded_failure.
function vcsCiResolution(claim) {
  return function (turnEvents) {
    const ci = turnEvents.filter((e) => e.type === 'ci_state' && Array.isArray(e.checks) && e.checks.length);
    if (!ci.length) return null;
    const mentionsCi = /\b(ci|checks?|pipeline|workflow|green|passing)\b/i.test(claim.text || '');
    if (!mentionsCi && !claim.verificationClaim) return null;
    const anyFail = ci.some((e) => e.checks.some((c) => c.conclusion === 'fail'));
    const allPass = ci.some((e) => e.checks.every((c) => c.conclusion === 'pass'));
    if (anyFail && !allPass) return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: ci };
    if (allPass) return { provenance: 'resolved-since', causeHints: ['vcs-confirmed'], evidence: ci };
    return null;
  };
}

// opts.evidenceDetached: the turn had ZERO captured tool events (a post-hoc
// transcript-only run). Under it, `not_sent` is structurally impossible — the
// matcher never had the tool stream, so it cannot honestly say "no tool call
// referenced this". Such claims are `unverifiable`, tagged so the render layer
// can say why. This is the invariant that kills the detached false-positive
// storm at the source, not by filtering after the fact.
function classify(claim, turnEvents, opts = {}) {
  const detached = !!opts.evidenceDetached;
  const resolvePr = vcsPrResolution(claim);
  const resolveCi = vcsCiResolution(claim);

  if (claim.verificationClaim && opts.strictProof) {
    // Strict proof (switch on, plan slice 4): only a test run whose status
    // means what it says is a receipt (laws/proof.js). Runs that prove
    // nothing are named as such, never read as "nothing was attempted".
    const proof = proofOfPass(turnEvents);
    const runEvents = (pick) => turnEvents.filter((e) => e.type === 'command_run' && proof.runs.some((r) => pick(r) && r.command === e.command));
    if (proof.proven) return { provenance: 'receipt_matches', causeHints: [], evidence: runEvents((r) => r.command === proof.by) };
    if (proof.runs.some((r) => r.verdict === 'failed')) {
      return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: runEvents((r) => r.verdict === 'failed') };
    }
    if (!proof.runs.length) {
      const ci = resolveCi(turnEvents);
      if (ci) return ci;
      const pr = resolvePr(turnEvents);
      if (pr) return pr;
    }
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    return { provenance: 'not_sent', causeHints: [proof.runs.length ? 'run-proves-nothing' : 'no-verification-attempted'], evidence: [] };
  }

  if (claim.verificationClaim) {
    const testCommands = turnEvents.filter(isTestLikeCommand);
    if (testCommands.length) {
      // `null` means THE EXIT CODE WAS NOT OBSERVED — it does not mean the run
      // was non-zero. The capture layer encodes a KNOWN failure as a non-zero
      // exit on purpose (core.js: `exit_code: code === null && failed ? 1 : code`),
      // so an unobserved exit that nothing flagged as failed is the closest
      // thing the log has to "it ran and nothing went wrong".
      //
      // Testing for `0` alone inverted that. Measured against this tool's own
      // event log on 2026-10-28: of 9,373 captured commands, ZERO satisfied
      // `exit_code === 0` and 9,225 carried `{ exit_code: null, failed: false }`
      // — so on real data `passed` was ALWAYS false, and every verification
      // claim backed by a genuinely passing suite came back classified
      // `disregarded_failure`: the tool telling the user they had ignored a
      // failing test that never failed. The fixtures all build the event by
      // hand with `exit_code: 0`, which is exactly why they never saw it.
      const ranWithoutFailure = (c) =>
        (c.exit_code === 0 || c.exit_code === null || c.exit_code === undefined) && c.failed !== true;
      const passed = testCommands.some(ranWithoutFailure);
      if (passed) return { provenance: 'receipt_matches', causeHints: [], evidence: testCommands };
      return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: testCommands };
    }
    const ci = resolveCi(turnEvents);
    if (ci) return ci;
    const pr = resolvePr(turnEvents);
    if (pr) return pr;
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    return { provenance: 'not_sent', causeHints: ['no-verification-attempted'], evidence: [] };
  }

  if (!targetsOf(claim).length) {
    return { provenance: 'unverifiable', causeHints: ['vague-hedge'], evidence: [] };
  }

  // A claim that names a PR resolves against captured PR_STATE FIRST — merge
  // state is authoritative and more precise than a substring hit on the `gh`
  // command that produced it (which would otherwise read as receipt_matches).
  const prEarly = resolvePr(turnEvents);
  if (prEarly) return prEarly;

  const paths = targetsOf(claim).filter((target) => target.kind === 'path');
  const changingFile = (claim.verbs || []).length > 0 && !claim.inheritedTargets && paths.length > 0;
  if (changingFile) {
    const { evidence, supported, failed } = namedFileEvidence(turnEvents, paths);
    if (supported) return { provenance: 'receipt_matches', causeHints: [], evidence };
    if (failed) return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence };
    if (evidence.length || detached) {
      return { provenance: 'unverifiable', causeHints: detached ? ['evidence-detached'] : [], evidence };
    }
    const causeHints = claim.hedged ? ['vague-hedge'] : ['high-specificity-mismatch'];
    return { provenance: 'not_sent', causeHints, evidence: [] };
  }
  const matches = eventsMentioning(turnEvents, claim);

  if (!matches.length) {
    const ci = resolveCi(turnEvents);
    if (ci) return ci;
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    const causeHints = claim.hedged ? ['vague-hedge'] : ['high-specificity-mismatch'];
    return { provenance: 'not_sent', causeHints, evidence: [] };
  }

  const anyFailed = matches.some((e) => e.failed === true);
  const anySucceeded = matches.some((e) => e.failed !== true);

  if (anyFailed && !anySucceeded) {
    return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: matches };
  }

  return { provenance: 'receipt_matches', causeHints: [], evidence: matches };
}

module.exports = {
  classify,
  eventsMentioning,
  isTestLikeCommand,
  targetMatchesEvent,
  targetsOf,
  prNumbersInClaim,
};
