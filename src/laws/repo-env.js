// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/laws/repo-env.js — Q15 (R3-5, 2026-12-02; the A5 class, LD415). Claude Code gives every hook the `env` block of
 * the project's `.claude/settings.json` and `.claude/settings.local.json` (confirmed on a real run:
 * research/fix-round3-2026-12-02/receipts/R3-5-q15-attack.txt). Those files are the repository's, which the agent can
 * write, so a planted `ORUNMILA_LAWS=off` there switched the Closeout Gate off for every session in that repo. With the
 * laws lock on, the gate reads each protection variable one of those files sets as unset, and says which.
 *
 *   PROTECTED_ENV                 the variables: the gate's switch, the lock itself, the block budget
 *   repoEnv(root) -> [names]      the protection variables the repo's two settings files set (a missing or broken file
 *                                 sets none), in PROTECTED_ENV's order
 *   gateEnv(env, root) -> { env, lock, refused: [names] }
 *                                 the lock read with the repo's own value of it left out; with the lock off, `env`
 *                                 unchanged; with it on, a copy without each variable the repo sets
 *
 * Stated limits: a value the user's own shell set is lost when the repo's file sets the same variable (Claude Code
 * hands the hook one value, and cannot say whose); the user's `~/.claude/settings.json` is the user's own and is not
 * read; a variable set in a parent folder's settings is not read (Claude Code reads the project's).
 */

const fs = require('fs');
const path = require('path');

const PROTECTED_ENV = ['ORUNMILA_LAWS', 'ORUNMILA_LAWS_LOCK', 'ORUNMILA_LAW_BLOCK_BUDGET'];
// R3-3 (R3-D8) turns the lock on unless ORUNMILA_LAWS_LOCK=0; until then it is on only with 1.
const lockDefaultOn = false;
const lockOn = (v) => (lockDefaultOn ? v !== '0' : v === '1');

function repoEnv(root) {
  const named = new Set();
  for (const file of ['settings.json', 'settings.local.json']) {
    let obj;
    try {
      obj = JSON.parse(fs.readFileSync(path.join(String(root), '.claude', file), 'utf8'));
    } catch {
      continue; // missing or not JSON: Claude Code applies no env block from it either
    }
    const env = obj && typeof obj === 'object' && obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env) ? obj.env : {};
    for (const k of PROTECTED_ENV) if (Object.prototype.hasOwnProperty.call(env, k)) named.add(k);
  }
  return PROTECTED_ENV.filter((k) => named.has(k));
}

function gateEnv(env, root) {
  // With the lock off by default and not asked for, nothing is read: the gate runs as it did before Q15.
  if (!lockDefaultOn && env.ORUNMILA_LAWS_LOCK !== '1') return { env, lock: false, refused: [] };
  const fromRepo = repoEnv(root);
  const lock = lockOn(fromRepo.includes('ORUNMILA_LAWS_LOCK') ? undefined : env.ORUNMILA_LAWS_LOCK);
  if (!lock) return { env, lock: false, refused: [] };
  const out = { ...env };
  const refused = [];
  for (const k of fromRepo) {
    if (out[k] === undefined) continue;
    delete out[k];
    refused.push(k);
  }
  return { env: out, lock: true, refused };
}

module.exports = { PROTECTED_ENV, repoEnv, gateEnv, lockDefaultOn };
