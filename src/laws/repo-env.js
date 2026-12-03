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
 *   repoEnvFiles(root, env, cwd) -> { named: { name: [files] }, unsure: [files] }
 *                                 R3e-3: each protection variable the settings files set, with the files that set it,
 *                                 and the files that are there but not readable as JSON
 *   repoEnv(root, env, cwd) -> [names]
 *                                 the protection variables those files set (a missing or empty file sets none; one not
 *                                 readable as JSON, all three), in PROTECTED_ENV's order
 *   gateEnv(env, root, cwd) -> { env, lock, refused: [names], sources: { name: { file, kind } } }
 *                                 the lock read with the repo's own value of it left out; with the lock off, `env`
 *                                 unchanged; with it on, a copy without each variable the repo sets, and for each the
 *                                 file it came from: kind 'set' (a project's or a parent folder's), 'own' (the user's
 *                                 own ~/.claude/settings.json) or 'unsure' (a file not readable as JSON)
 *   refusalWords(name, source)    R3e-3: the gate's note for one refused variable, naming its file
 * `cwd` is the working folder walked from (default process.cwd()); a test passes its own scratch folder.
 *
 * F10 (the deep sweep, 2026-12-03; the gate's twin of the starter's R3c-2): the folders read are every folder from the
 * gate's root, from the working folder and from CLAUDE_PROJECT_DIR (when absolute) up to the file system's root, each
 * by its real path and once, so a hook whose root or folder is a subfolder of the repo, or pointed at one, still reads
 * the repo's files. A settings file that is there but cannot be read as JSON may set any of the three, so it counts as
 * setting all three (R3-D31's rule); an empty one (no bytes, or only whitespace) sets nothing (R3e-3). On Windows the
 * walk ends at the drive (C:\) or the share (\\server\share\).
 *
 * Stated limits: a value the user's own shell set is lost when a settings file on the way up sets the same variable
 * (Claude Code hands the hook one value, and cannot say whose); for a repo under the home folder that includes the
 * user's own `~/.claude/settings.json` (R3-D30's rule: the user's way off is their own shell); a settings file on none
 * of the three ways up is not read.
 */

const fs = require('fs');
const os = require('os');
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

function repoEnvFiles(root, env = process.env, cwd = process.cwd()) {
  const starts = [String(root), cwd];
  if (env && typeof env.CLAUDE_PROJECT_DIR === 'string' && path.isAbsolute(env.CLAUDE_PROJECT_DIR)) starts.push(env.CLAUDE_PROJECT_DIR);
  const named = {};
  const unsure = [];
  const seen = new Set();
  for (const start of starts) {
    for (let d = real(start); ; d = path.dirname(d)) {
      if (seen.has(d)) break; // the rest of the way up was read from an earlier start
      seen.add(d);
      for (const name of ['settings.json', 'settings.local.json']) {
        const file = path.join(d, '.claude', name);
        let obj;
        try {
          const text = fs.readFileSync(file, 'utf8');
          if (!text.trim()) continue; // R3e-3: an empty file sets nothing
          obj = JSON.parse(text);
        } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unsure.push(file); // there, not JSON: cannot be told
          continue;
        }
        const block = obj && typeof obj === 'object' && obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env) ? obj.env : {};
        for (const k of PROTECTED_ENV) if (Object.prototype.hasOwnProperty.call(block, k)) (named[k] = named[k] || []).push(file);
      }
      if (path.dirname(d) === d) break;
    }
  }
  return { named, unsure };
}

function repoEnv(root, env = process.env, cwd = process.cwd()) {
  const { named, unsure } = repoEnvFiles(root, env, cwd);
  return PROTECTED_ENV.filter((k) => named[k] || unsure.length);
}

/** R3e-3: the file a refused variable came from, and which kind of file it is. */
function sourceOf(k, { named, unsure }) {
  if (named[k]) {
    const file = named[k][0];
    const own = real(path.dirname(path.dirname(file))) === real(os.homedir());
    return { file, kind: own ? 'own' : 'set' };
  }
  return { file: unsure[0], kind: 'unsure' };
}

/** R3e-3: the gate's note for one refused variable, in words true for its file's kind. */
function refusalWords(k, { file, kind }) {
  if (kind === 'own') return `${k} is set by ${file}, your own Claude Code settings, whose env block Claude Code hands every hook as it does a project's, so the hook cannot tell whose it is; with the laws lock on the gate reads it as unset (Q15). Your way off is your own shell: ${k === 'ORUNMILA_LAWS' ? 'ORUNMILA_LAWS=off, or ' : ''}ORUNMILA_LAWS_LOCK=0`;
  if (kind === 'unsure') return `${k} may be set by ${file}, which is there but could not be read as JSON, so whether it sets it cannot be told; with the laws lock on the gate reads it as unset (Q15)`;
  return `${k} is set by ${file} (a .claude settings env block, which the agent can write); with the laws lock on the gate reads it as unset (Q15)`;
}

function gateEnv(env, root, cwd = process.cwd()) {
  // With the lock off by default and not asked for, nothing is read: the gate runs as it did before Q15.
  if (!lockDefaultOn && env.ORUNMILA_LAWS_LOCK !== '1') return { env, lock: false, refused: [], sources: {} };
  const files = repoEnvFiles(root, env, cwd);
  const fromRepo = PROTECTED_ENV.filter((k) => files.named[k] || files.unsure.length);
  const lock = lockOn(fromRepo.includes('ORUNMILA_LAWS_LOCK') ? undefined : env.ORUNMILA_LAWS_LOCK);
  if (!lock) return { env, lock: false, refused: [], sources: {} };
  const out = { ...env };
  const refused = [];
  const sources = {};
  for (const k of fromRepo) {
    if (out[k] === undefined) continue;
    delete out[k];
    refused.push(k);
    sources[k] = sourceOf(k, files);
  }
  return { env: out, lock: true, refused, sources };
}

module.exports = { PROTECTED_ENV, repoEnv, repoEnvFiles, gateEnv, refusalWords, lockDefaultOn };
