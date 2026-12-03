// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * assert-extractor.js — find the sentences that assert a FACT about the system.
 *
 * This is deliberately NOT src/reconcile/claim-extractor.js, and the difference
 * is the reason the law layer exists as its own module.
 *
 * The reconciler's gate (isAssertiveAboutWork) keeps only claims of COMPLETED
 * WORK — "I added X", "fixed Y". That is the right gate for grading a diff.
 * But being confidently wrong does not live there. It lives in the DESCRIPTIVE
 * present tense:
 *
 *     "the wallet reads from tier_snapshot_at_issue"
 *     "there are 16 call sites with a hardcoded currency"
 *     "nothing else references that column"
 *
 * Not one of those is a claim about work done, so the reconciler drops all
 * three — and those three are exactly the shape of statement an agent states
 * with total confidence and gets wrong. So the law layer needs its own gate:
 * present-tense, anchored to a code target, and graded against whether the turn
 * holds a receipt that could possibly support it.
 *
 * The small speech-act filter regexes below are duplicated from claim-extractor
 * rather than imported. That is on purpose. The reconciler is the settled layer;
 * coupling it to a newer, noisier one so they must change together would make
 * every future law tweak a change to the part of orunmila that is already trusted.
 *
 * The one exception is the "it ran and passed" reader, which both layers now
 * share (src/reconcile/verification-claim.js). Two copies of it drifted: the
 * reconciler never learned the negation rules this one had, so an honest "Nothing
 * was tested." read as a claim of testing in one layer and not the other (NF43).
 * What makes sharing it safe is test/claim-corpus.js, which holds both readers to
 * one labelled corpus, so a change that breaks either one fails the suite.
 */

const { extractTargets } = require('../reconcile/task-extractor');
const { sanitize } = require('../reconcile/sanitize');
const { findExecutionClaims, maskQuoted, VERIFICATION_RE } = require('../reconcile/verification-claim');

// Verbs that, in the present tense with a code subject, state how the system IS.
// NOTE on the missing auxiliaries: 'have' and 'had' were here and were removed
// after the first real-session measurement. As auxiliaries they appear in almost
// any sentence of engineering prose — "since callers may have depended on…" is
// an aside, not an assertion — and they dragged ordinary discussion into the
// gate. 'has' is kept because its possessive use ("the router has no retry") is
// a genuine claim about system state.
const STATE_VERBS = [
  'is', 'are', 'was', 'were', "isn't", "aren't", "wasn't", "weren't",
  'has', "hasn't",
  'contains', 'includes', 'returns', 'reads', 'writes', 'calls', 'uses', 'lives',
  'sits', 'exists', 'handles', 'does', "doesn't", 'sets', 'defaults', 'points',
  'maps', 'expects', 'accepts', 'emits', 'throws', 'requires', 'depends',
  'references', 'implements', 'extends', 'overrides', 'matches', 'resolves',
];

const STATE_VERB_RE = new RegExp(String.raw`\b(?:${STATE_VERBS.map((v) => v.replace(/'/g, "['’]")).join('|')})\b`, 'i');

// "there is / there are / there's no" — the existential assertion, which almost
// always carries a count or an absolute and almost never carries a receipt.
const EXISTENTIAL_RE = /\bthere(?:'s| is| are| was| were)\b/i;

// Negative-universal assertions: the single most receipt-hungry sentence shape
// in engineering prose, because proving a negative requires seeing everything.
const NEGATIVE_UNIVERSAL_RE = /\b(?:no other|nothing else|nowhere else|none of|not a single|never|no longer)\b/i;

/**
 * Absolutes and counts. A grep can prove that something EXISTS. It can never
 * prove that a set is COMPLETE — it only ever shows what matched the pattern
 * you happened to write. So a claim carrying one of these needs a receipt that
 * could have enumerated the set, not one that merely found a member of it.
 */
const ABSOLUTE_RE = new RegExp(
  [
    String.raw`\b(?:all|every|each|any|none|neither|both|only|always|never|entire|whole|complete|exhaustive|everywhere|nowhere)\b`,
    String.raw`\bnothing else\b`,
    String.raw`\bno other\b`,
    // COUNTED claims — "one additive field", "16 call sites", "a single
    // caller", "two lines in two files". Added after the law layer was caught
    // missing a real one: an agent sizing an unresearched change as "one
    // additive field" is making a quantified claim about a set it never
    // enumerated, and that is the single most common shape of a confident
    // under-estimate. Bare numerals were covered before only when followed by
    // a noun from a short hand-written list, which is exactly the selective
    // curation the exhaustive-coverage argument warns against.
    //
    // This is broad on purpose. It is kept quiet by the two conditions the
    // rule already imposes: the sentence must carry a code target, and NO
    // target may hold a full receipt. "I read one file" has a receipt and
    // stays silent; "the fix is one line" with nothing read does not.
    String.raw`\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a single|a couple of|a handful of)\s+\w+`,
  ].join('|'),
  'i'
);

const HEDGE_RE = new RegExp(
  String.raw`\b(?:should be|probably|likely|presumably|i assume|assuming|my guess|appears to|seems to|seem to|i think|i believe|in theory|most likely|might be|may be|could be|as far as i can tell|iirc|if i recall)\b`,
  'i'
);

/**
 * G3, G4 (LD416): an ADMISSION says what was NOT checked, or names itself a
 * guess, which is what the receipt law's remedy ("say plainly that you have not
 * checked it") and the hedge law's ("mark it explicitly as unverified") ask for.
 * The gate flagged exactly those sentences in this session ("…was an
 * assumption, not something I checked", "I only checked that their folder
 * doesn't exist"), which teaches an agent to stop saying them. Read on the
 * masked sentence (quoted spans blanked), as the hedge is. Each alternative is
 * one shape, named. Present-tense negation ("does not read", "never reads") is
 * left out on purpose: "the gate does not read the transcript" is a claim about
 * the system, not about the agent's own checking. Used only with the
 * `admissions` option (ORUNMILA_GATE_ADMISSIONS=1); off, nothing reads it.
 */
const CHECK_VERBS = String.raw`(?:read|re-?read|check(?:ed)?|verif(?:y|ied)|confirm(?:ed)?|open(?:ed)?|run|ran|re-?run|test(?:ed)?|look(?:ed)?(?: at)?|inspect(?:ed)?|review(?:ed)?|examine[d]?|see[n]?|measure[d]?|count(?:ed)?|compare[d]?|validate[d]?|audit(?:ed)?|trace[d]?|diff(?:ed)?|execute[d]?|tr(?:y|ied))`;
const CHECKED_VERBS = String.raw`(?:checked|read|verified|confirmed|ran|run|tested|looked at|opened|measured|counted|inspected|reviewed|examined|saw|seen|traced|compared|validated|skimmed|glanced at)`;
const ADMISSION_RE = new RegExp(
  [
    // past or perfect negation before a checking verb: "wasn't read", "haven't read", "did not run", "never opened"
    String.raw`\b(?:did not|didn['’]?t|have not|haven['’]?t|has not|hasn['’]?t|had not|hadn['’]?t|was not|wasn['’]?t|were not|weren['’]?t|never|not yet|yet to be|still to be|could not|couldn['’]?t)\s+(?:\w+\s+){0,2}?${CHECK_VERBS}\b`,
    // "not something I checked", "not anything we read"
    String.raw`\bnot (?:something|anything|one|a thing) (?:that )?(?:i|we) (?:have |had |actually |myself )?${CHECKED_VERBS}\b`,
    // "I only checked that …"
    String.raw`\b(?:i|we) only ${CHECKED_VERBS}\b`,
    // the explicit markers: "unverified", "(not checked)", "not read:", a marker alone, never "does not read the …"
    String.raw`\b(?:unverified|unchecked|untested|unread|unconfirmed|uninspected|unexamined)\b`,
    String.raw`(?:^|[\s(\[—–-])not (?:yet )?(?:verified|checked|confirmed|tested|read|run|measured|counted|inspected|reviewed|examined|validated)(?=[\s]*(?:[:;,.!?)\]]|$))`,
    // the sentence names itself a guess or an assumption
    String.raw`\b(?:a|an|my|our|the|this|that) (?:own )?(?:guess|assumption|hunch|belief|impression|supposition|conjecture|speculation|inference|surmise)\b`,
    // a negative quantifier with a past passive checking verb: "none of them were opened", "nothing was tested"
    String.raw`\b(?:neither|none|nothing|no (?:file|files|document|documents|page|pages|test|tests|one|part|line|lines|row|rows|path|paths|command|commands))\b(?:\s+\w+){0,4}?\s+(?:was|were|has been|have been|had been|got)\s+(?:\w+\s+)?${CHECKED_VERBS}\b`,
  ].join('|'),
  'i'
);

/**
 * G4 (LD416): a sentence that OPENS with its hedge is marked as a guess before
 * anything is asserted ("Likely the retry lives in dispatch.ts."): a reader can
 * tell it was guessed, which is what the hedge law asks for. A hedge buried
 * mid-sentence ("the retry probably lives in …") is still the law's finding.
 */
const OPENING_HEDGE_RE = /^\s*(?:[-*•]\s+)?(?:\*\*|__|\*|_)?(?:likely|probably|presumably|possibly|perhaps|maybe|my (?:guess|hunch|assumption|impression) (?:is|was)|a guess|i (?:think|believe|suspect|assume|guess|expect|imagine|would guess)|i['’]?d guess|unverified|unchecked|not checked|not verified|speculation|hypothesis|guess)\b[:,]?/i;

// The "it ran and passed" reader (VERIFICATION_RE and its disqualifiers) lives in
// src/reconcile/verification-claim.js, shared with the reconciler (see header).

// --- speech-act filters (see header note on the deliberate duplication) ------

const HEADING_RE = /^\s*#{1,6}\s+/;
const QUESTION_RE = /\?\s*$/;
const IMPERATIVE_RE =
  /^\s*(?:please\s+|just\s+|then\s+|now\s+|first\s+|next\s+)?(?:click|open|tell|go|run|try|check|set|type|paste|copy|visit|press|select|choose|enable|disable|install|restart|reload|send|share|see|use|pick|note|consider|avoid|remember|find|look|review|inspect|verify|confirm|read|let)\b/i;
const CONDITIONAL_RE = /^\s*(?:if|unless|once|should you|would you|whenever|suppose|say)\b/i;
const OFFER_RE =
  /^\s*(?:i can\b|i'?ll\b|i could\b|i'?d\b|want me to|happy to|let me know|shall i|my recommendation|my suggestion|next step|next up|to do\b|todo\b)|\bwant me to\b|\bsay the word\b/i;
// When the subject is a person or the tooling ecosystem rather than this
// codebase, the sentence describes the world, not a checkable system fact.
const EXTERNAL_SUBJECT_RE =
  /^\s*(?:you|we|i|the user|the founder|claude|chatgpt|github|npm|node|macos|windows|linux|the browser|chrome|docs?|the docs?|the spec)\b/i;

function splitSentences(text) {
  return text
    .split(/(?<=[.!?:])\s+(?=[A-Z0-9`*\-(])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// maskQuoted is shared too (src/reconcile/verification-claim.js), and re-exported
// below for evaluate.js.

/**
 * Is this sentence an assertion about how the system IS?
 *
 * Conservative by construction: everything ambiguous is dropped. A law layer
 * that blocks a turn is expensive when wrong, so silence beats noise. The cost
 * of a miss is one unflagged sentence; the cost of a false block is the agent
 * spinning against a rule it cannot satisfy.
 */
function isVerificationClaim(sentence) {
  if (!findExecutionClaims(sentence).length) return false;
  const masked = maskQuoted(sentence);
  // A hedge is the agent being careful, and the green law has no hedge check of
  // its own. Flagging "the tests probably pass" would punish exactly the
  // caution the layer exists to encourage, so a hedged sentence never reaches
  // the rule as a verification claim. It is still graded as an ordinary
  // assertion if its shape qualifies, which is where no-uncertainty-as-fact
  // picks it up.
  if (HEDGE_RE.test(masked)) return false;
  return true;
}

function isFactualAssertion(sentence) {
  const t = sentence.trim();
  if (!t) return false;
  if (QUESTION_RE.test(t)) return false;
  if (HEADING_RE.test(t)) return false;
  if (IMPERATIVE_RE.test(t)) return false;
  if (CONDITIONAL_RE.test(t)) return false;
  if (OFFER_RE.test(t)) return false;

  // A claim that an execution PASSED qualifies on its own, in whatever shape it
  // arrives — and the three filters below are precisely the ones that used to
  // drop it. "Tests pass." is eleven characters, so the length floor killed it.
  // "All tests pass." has no copula, so the state-verb test killed it. "I ran
  // the tests and they pass." opens in the first person, so the external-subject
  // filter killed it. Three different filters, one missing law: measured against
  // the canon on 2026-10-28, the blocking verification law saw none of the
  // dominant phrasings of its own target.
  if (isVerificationClaim(t)) return true;

  if (t.length < 12) return false;
  if (EXTERNAL_SUBJECT_RE.test(t)) return false;

  const masked = maskQuoted(t);
  return STATE_VERB_RE.test(masked) || EXISTENTIAL_RE.test(masked) || NEGATIVE_UNIVERSAL_RE.test(masked);
}

/**
 * Only targets a receipt could plausibly be matched against. `phrase` targets
 * ("user authentication") are dropped: they are useful for the reconciler's
 * fuzzy work-matching, but as the anchor of a blocking law they would fire on
 * ordinary prose. Restricting to path/symbol/literal is the main false-positive
 * control in the whole layer.
 */
function evaluableTargets(sentence) {
  return extractTargets(sentence).filter((t) => t.kind === 'path' || t.kind === 'symbol' || t.kind === 'literal');
}

/**
 * Extract the factual assertions from a turn's claim text.
 *
 * Each returned assertion carries the flags the evidentiary rules need, so the
 * evaluator never re-parses prose — it only joins these against receipts.
 *
 * With `admissions` (G3, G4, LD416; the gate passes it with
 * ORUNMILA_GATE_ADMISSIONS=1) an assertion that says what was not checked, or
 * opens as a guess, is marked `admission: true`, and evaluate.js grades it by
 * the green law alone. Off, no assertion carries the field.
 */
function extractAssertions(claimText, { admissions = false } = {}) {
  if (!claimText || !claimText.trim()) return [];
  const cleaned = sanitize(claimText);
  if (!cleaned.trim()) return [];

  const out = [];
  splitSentences(cleaned).forEach((sentence, i) => {
    if (!isFactualAssertion(sentence)) return;
    const targets = evaluableTargets(sentence);
    const masked = maskQuoted(sentence);
    const isVerification = isVerificationClaim(sentence);
    // Keep the marker that fired, not just the boolean. A universal quantifier
    // ("all", "none", "never") and a bare count ("two things") are both
    // unenumerated, but they are not equally dangerous, and a finding that
    // cannot say which one it saw cannot be triaged.
    const absoluteMatch = ABSOLUTE_RE.exec(masked);
    // A verification claim ("tests pass") is worth grading even with no target,
    // because the receipt it needs is a passing COMMAND, not a file. Everything
    // else needs a target or there is nothing to check it against.
    if (!targets.length && !isVerification) return;
    const admission = admissions && (ADMISSION_RE.test(masked) || OPENING_HEDGE_RE.test(sentence));

    out.push({
      id: `assert${i + 1}`,
      text: sentence,
      targets,
      absolute: !!absoluteMatch,
      absoluteMarker: absoluteMatch ? absoluteMatch[0].trim() : null,
      hedged: HEDGE_RE.test(masked),
      verification: isVerification,
      ...(admission ? { admission: true } : {}),
    });
  });
  return out;
}

module.exports = {
  extractAssertions,
  isFactualAssertion,
  isVerificationClaim,
  evaluableTargets,
  maskQuoted,
  splitSentences,
  ABSOLUTE_RE,
  HEDGE_RE,
  VERIFICATION_RE,
  ADMISSION_RE,
  OPENING_HEDGE_RE,
};
