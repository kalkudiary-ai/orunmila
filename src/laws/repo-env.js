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
 * F10 (the deep sweep, 2026-12-03; the gate's twin of the starter's R3c-2): the folders read are every folder from the
 * gate's root, from the working folder and from CLAUDE_PROJECT_DIR (when absolute) up to the file system's root, each
 * by its real path and once, so a hook whose root or folder is a subfolder of the repo, or pointed at one, still reads
 * the repo's files. A settings file that is there but cannot be read as JSON may set any of the three, so it counts as
 * setting all three (R3-D31's rule). On Windows the walk ends at the drive (C:\) or the share (\\server\share\).
 *
 * Stated limits: a value the user's own shell set is lost when a settings file on the way up sets the same variable
 * (Claude Code hands the hook one value, and cannot say whose); for a repo under the home folder that includes the
 * user's own `~/.claude/settings.json` (R3-D30's rule: the user's way off is their own shell); a settings file on none
 * of the three ways up is not read.
 */

const fs = require('fs');
const path = require('path');

const PROTECTED_ENV = ['ORUNMILA_LAWS', 'ORUNMILA_LAWS_LOCK', 'ORUNMILA_LAW_BLOCK_BUDGET'];
// R3-3 (R3-D8): the lock is on unless ORUNMILA_LAWS_LOCK=0.
const lockDefaultOn = true;
const lockOn = (v) => (lockDefaultOn ? v !== '0' : v === '1');

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

function repoEnv(root, env = process.env) {
  const starts = [String(root), process.cwd()];
  if (env && typeof env.CLAUDE_PROJECT_DIR === 'string' && path.isAbsolute(env.CLAUDE_PROJECT_DIR)) starts.push(env.CLAUDE_PROJECT_DIR);
  const named = new Set();
  const seen = new Set();
  for (const start of starts) {
    for (let d = real(start); ; d = path.dirname(d)) {
      if (seen.has(d)) break; // the rest of the way up was read from an earlier start
      seen.add(d);
      for (const file of ['settings.json', 'settings.local.json']) {
        let obj;
        try {
          obj = JSON.parse(fs.readFileSync(path.join(d, '.claude', file), 'utf8'));
        } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') for (const k of PROTECTED_ENV) named.add(k); // there, not JSON: cannot be told
          continue;
        }
        const block = obj && typeof obj === 'object' && obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env) ? obj.env : {};
        for (const k of PROTECTED_ENV) if (Object.prototype.hasOwnProperty.call(block, k)) named.add(k);
      }
      if (path.dirname(d) === d) break;
    }
  }
  return PROTECTED_ENV.filter((k) => named.has(k));
}

function gateEnv(env, root) {
  // With the lock off by default and not asked for, nothing is read: the gate runs as it did before Q15.
  if (!lockDefaultOn && env.ORUNMILA_LAWS_LOCK !== '1') return { env, lock: false, refused: [] };
  const fromRepo = repoEnv(root, env);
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
