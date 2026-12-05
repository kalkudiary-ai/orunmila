// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const PR_URL = /https?:\/\/[^\s<>()[\]`]+\/pull\/(\d+)/gi;
const PR = String.raw`(?:pr\s*#?\s*\d+|#\d+)`;
const LANDED = String.raw`(?:merged|landed|shipped)`;
const subject = new RegExp(String.raw`^\s*(?:[-*•]\s*)?${PR}\s+(?:(?:is|was|has been)\s+)?${LANDED}\b`, 'i');
const action = new RegExp(String.raw`^\s*(?:[-*•]\s*)?(?:(?:I|we)\s+(?:(?:have|just)\s+)?)?${LANDED}\s*:?\s*(?:it\s+(?:in|as)\s+)?${PR}\b`, 'i');
const attached = new RegExp(String.raw`(?:\bwas fixed by\s+${PR},?\s+which\s+(?:is|was|has been)\s+${LANDED}|^\s*(?:I|we)\s+[^\n]*?\bin\s+${PR}\s+and\s+${LANDED}\s+it)\s*[.!]?$\s*`, 'i');

function prLandingClaim(text) {
  const normalized = String(text || '').replace(PR_URL, 'PR #$1').replace(/`/g, '');
  return subject.test(normalized) || action.test(normalized) || attached.test(normalized);
}

function withoutPrUrls(text) {
  return String(text || '').replace(PR_URL, ' ');
}

module.exports = { PR_URL, prLandingClaim, withoutPrUrls };
