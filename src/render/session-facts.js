// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/render/session-facts.js — PG1 (F33; MR3, LD316; DOC3, LD340): what the pages that show a session (`orunmila trail`,
 * the dashboard) read from its logs in <home>/sessions/<id>/, besides the old event log: the witness gap from the odù
 * log, and the Babaláwo's verdict from the verdict log. Each is null when its log is missing or does not verify, so a
 * page says it is not shown rather than show nothing as clean. Read only; one place, so the two pages cannot drift.
 * W1 (fix round 3): and whether the Sentinel's own watch rows in the raw log prove it watched (`watch`), so neither
 * page calls a session clean that they do not.
 */

const fs = require('fs');
const path = require('path');

function readVerified(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (!require('../verify/chain').verifyText(text).ok) return null;
    return text.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  } catch {
    return null; // missing, unreadable or not JSON: not shown
  }
}

/** W1 (fix round 3): the Sentinel's watch rows read back from the raw log (src/opon/watch/proof.js); null when it is missing or does not verify. */
function watchOf(dir) {
  try {
    const raw = require('../verify/session').checkLog(dir, 'raw');
    if (!raw.ok || !raw.records.length) return null;
    const recs = raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec);
    return require('../opon/watch/proof').watchProof({ header: recs[0], marks: recs.slice(1) });
  } catch {
    return null;
  }
}

function sessionFacts(home, sessionId) {
  let dir;
  try {
    dir = path.join(home, 'sessions', require('../opon/intake/paths').sessionFolderName(sessionId));
  } catch {
    return { witnesses: null, judge: null, watch: null }; // an id unsafe as a folder name has no session log
  }
  const report = require('../babalawo/report');
  const odus = readVerified(path.join(dir, 'odu.jsonl'));
  const verdicts = readVerified(path.join(dir, 'verdict.jsonl'));
  const watch = watchOf(dir);
  // R3-6: the joint figure leads, with the watched times the Sentinel's rows give (none read: every inside edit it did not record is unproven).
  // R3d-1 (F1): the judge's line through the same watch proof as the report, so a page never says Clean where it says Unproven.
  return { witnesses: odus ? report.witnessGap(odus, { watch: watch || { proven: false, why: 'no_rows', unproven_edits: [] } }) : null, judge: verdicts ? report.verdictLine(verdicts, { watch }) : null, watch };
}

module.exports = { sessionFacts, watchOf };
