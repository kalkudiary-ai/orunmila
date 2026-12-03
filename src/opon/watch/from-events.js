// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/from-events.js — W1 on the hooks' route (2026-12-03; research/fix-watch-2026-12-03/decisions.md W-D1 to
 * W-D6): whether the standalone Sentinel (`orunmila watch`, `watch-fs`) proves it watched a session the intake did not
 * record. It turns the event log into what the one proof reads (src/opon/watch/proof.js), so every surface gives one
 * answer by one rule:
 *
 *   watchFromEvents(events, sessionId) -> watchProof's answer with route 'watch', or null when no event names the session
 *     header   project_root: the first working folder the session's events record (`cwd`, the hooks' W-D3), as the
 *              intake's header takes its first payload's; config.exclusions: what the project's first started row says
 *              the Sentinel skips by design
 *     marks    each `sentinel_watch` row as a process mark on { kind: process, name: sentinel } (started, tick, exited;
 *              detail root, watchers, beat_ms, watched_as); each agent file write that did not fail as a `modified`
 *              file mark, its path normalised against the project as the intake does (inside: relative, `/`; outside:
 *              absolute, outside: true); each command as an `exited` command mark (W2's named write targets)
 *     time     each event's `ts` (the wall clock both processes stamp), in ns
 *   readEvents(home)  the event log in <home>, parsed, a line that is not JSON left out; [] when there is none. Kept
 *                     while the file's size and time are unchanged, so the dashboard reads it once for all its cards.
 */

const fs = require('fs');
const path = require('path');
const { watchProof } = require('./proof');
const { isCaseInsensitive } = require('../intake/paths');

const NS_PER_MS = 1000000n;
const monoOf = (ts) => {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? String(BigInt(Math.trunc(ms)) * NS_PER_MS) : null;
};

function readEvents(home) {
  const file = path.join(home, 'events.jsonl');
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return [];
  }
  const key = `${file}\0${st.size}\0${st.mtimeMs}`;
  if (readEvents.cache && readEvents.cache.key === key) return readEvents.cache.events;
  const events = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* a half-written line */
    }
  }
  readEvents.cache = { key, events };
  return events;
}

/** The real path of `p` by the OS's own call (fs.realpathSync.native), resolved on its deepest folder that exists. */
function realNative(p) {
  let cur = p;
  const tail = [];
  while (!fs.existsSync(cur)) {
    const up = path.dirname(cur);
    if (up === cur) break;
    tail.unshift(path.basename(cur));
    cur = up;
  }
  let real;
  try {
    real = fs.realpathSync.native(cur);
  } catch {
    real = path.resolve(cur);
  }
  return path.join(real, ...tail);
}

function watchFromEvents(events, sessionId) {
  const mine = events.filter((e) => e && e.session_id === sessionId);
  if (!mine.length) return null;
  const firstCwd = mine.find((e) => typeof e.cwd === 'string' && e.cwd);
  const root = firstCwd ? firstCwd.cwd : null;
  let ci = process.platform === 'darwin' || process.platform === 'win32';
  if (root) {
    try {
      ci = isCaseInsensitive(root);
    } catch {
      /* the folder is gone: the platform's default */
    }
  }
  // As the intake normalises a mark's path (relative inside, `/` separators, folded when the file system ignores case),
  // but each side resolved with fs.realpathSync.native, as the hooks' `cwd` and the watch rows' root are: Node's
  // JavaScript realpath keeps a Windows 8.3 short name (C:\Users\RUNNER~1) that the native one expands, so an edit
  // inside the project read as outside it, left the proof, and the session read proven with nothing proven (CI run
  // 47194119794, Windows). A path whose own folder is gone is resolved on its deepest folder that exists.
  const fold = (s) => (ci ? s.toLowerCase() : s);
  const realRoot = root === null ? null : realNative(root); // no project folder: no edit is read (below)
  const norm = (p, base) => {
    const abs = realNative(path.resolve(base || root, String(p)));
    const rel = path.relative(fold(realRoot), fold(abs));
    const outside = rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
    return { path: (outside ? abs : rel || '.').split(path.sep).join('/'), outside };
  };
  const marks = [];
  let exclusions = null;
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    const mono_ns = monoOf(e.ts);
    if (mono_ns === null) continue;
    if (e.type === 'sentinel_watch' && typeof e.root === 'string' && ['started', 'tick', 'exited'].includes(e.says)) {
      const detail = { root: e.root, watchers: e.watchers };
      if (e.says === 'started') {
        detail.beat_ms = e.beat_ms;
        detail.watched_as = typeof e.watched_as === 'string' ? e.watched_as : 'project';
        if (exclusions === null && root !== null && e.root === root && Array.isArray(e.exclusions)) exclusions = e.exclusions.filter((x) => typeof x === 'string');
      }
      marks.push({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says: e.says, mono_ns, observed_at: e.ts, detail });
      continue;
    }
    if (e.session_id !== sessionId || root === null) continue;
    if (e.type === 'file_write' && e.source === 'hook' && !e.failed && typeof e.path === 'string' && e.path) {
      const n = norm(e.path, typeof e.cwd === 'string' && e.cwd ? e.cwd : root);
      marks.push({ source: 'hook', target: { kind: 'file', path: n.path, ...(n.outside ? { outside: true } : {}) }, says: 'modified', mono_ns, observed_at: e.ts, detail: {} });
    } else if (e.type === 'command_run' && typeof e.command === 'string') {
      marks.push({ source: 'hook', target: { kind: 'command', text: e.command }, says: 'exited', mono_ns, observed_at: e.ts, detail: {} });
    }
  }
  return watchProof({ header: { project_root: root, config: { exclusions: exclusions || [] } }, marks }, { route: 'watch' });
}

module.exports = { watchFromEvents, readEvents };
