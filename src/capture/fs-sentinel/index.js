#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * index.js  (orunmila watch-fs)
 *
 * The Filesystem Sentinel entry point — PRD 6.4, "the most important addition."
 * This is the independent observer: it watches the project tree itself and logs
 * a file_write event for every real content change, whether or not any agent
 * hook announced it. The hook stream is what the agent SAYS it did; this stream
 * is what the disk actually shows. The gap between them is the untracked_write
 * the reconciler later surfaces at the top of the report.
 *
 * It deliberately reuses the SAME event log and the SAME unifiedDiff() the hook
 * layer uses, with source:"fs-sentinel" as the only discriminator — so the
 * reconciler can compare like with like.
 *
 * Correlation honesty: this process does not know Claude Code's session_id or
 * turn_id (it's a separate process). So sentinel events are stamped
 * turn_id:null / session_id:null and the reconciler buckets them into a turn by
 * TIMESTAMP WINDOW (see matcher untracked_write). That heuristic is documented,
 * not hidden — its one failure mode (a write near a turn boundary landing in the
 * adjacent turn) is visible, never silent.
 *
 * Pipeline per raw fs event:
 *   walker(onPath) -> debounce(~150ms per path) -> store.diffAndUpdate (hash
 *   compare, drops touch-without-modify) -> append file_write event.
 */

const fs = require('fs');
const path = require('path');
const { append, TYPES } = require('../../store/eventlog');
const { unifiedDiff } = require('../../reconcile/difftool');
const { redactString } = require('../../store/secrets');
const { createWalker } = require('./walker');
const { createStore } = require('./hasher');
const { effectiveIgnore, isIgnored } = require('./ignore');

const DEBOUNCE_MS = 150;

function startSentinel(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const ignoreList = effectiveIgnore(root, opts);
  const store = createStore();

  const pending = new Map(); // absPath -> timeout handle (debounce)
  const log = opts.log || ((msg) => process.stderr.write(msg + '\n'));

  function onError(err) {
    log(`[fs-sentinel] ${err.message}`);
  }

  function emit(absPath) {
    const change = store.diffAndUpdate(absPath);
    if (!change) return; // unchanged content — the touch-without-modify drop.

    // Canonicalise to forward slashes so the event log is platform-independent
    // (Windows path.relative yields back-slashes): the reconciler's basename
    // match, the diff headers, and the HTML report all assume POSIX separators.
    const relPath = path.relative(root, absPath).split(/[\\/]/).join('/');
    // Both sides are redacted whole before diffing, as in the hook layer. A
    // hunk inside a key file shows key lines with neither BEGIN nor END, and
    // nothing could recognise them once the diff had cut them out.
    let diff;
    let kinds = [];
    if (change.binary) {
      diff = `Binary file ${relPath} changed (${change.kind}).`;
    } else {
      const b = redactString(change.before);
      const a = redactString(change.after);
      diff = unifiedDiff(b.text, a.text, relPath);
      kinds = [...new Set(b.kinds.concat(a.kinds))];
    }

    const event = {
      session_id: null, // unknown from this process; correlated by time window
      turn_id: null,
      agent: 'fs-sentinel',
      source: 'fs-sentinel',
      type: TYPES.FILE_WRITE,
      path: absPath,
      rel_path: relPath,
      diff,
      hash_before: change.hash_before,
      hash_after: change.hash_after,
      binary: !!change.binary,
      change_kind: change.kind,
      failed: false,
    };
    if (kinds.length) event.redactions = kinds;
    append(event);

    if (opts.verbose) log(`[fs-sentinel] ${change.kind} ${relPath}`);
  }

  function onPath(absPath) {
    // Coalesce a burst of raw events for the same path (atomic-save dance).
    const prev = pending.get(absPath);
    if (prev) clearTimeout(prev);
    pending.set(
      absPath,
      setTimeout(() => {
        pending.delete(absPath);
        emit(absPath);
      }, DEBOUNCE_MS)
    );
  }

  const walker = createWalker({
    root,
    isIgnored: (rel) => isIgnored(rel, ignoreList),
    onPath,
    onError,
    onWatcherCount: opts.onWatcherCount,
  });

  // Initial walk seeds baselines so pre-existing files don't all emit a write,
  // and so a later edit reads as a real diff against known content.
  const files = walker.start();
  for (const f of files) store.seed(f);

  log(
    `[fs-sentinel] watching ${root} ` +
      `(${walker.watcherCount()} dirs, ${files.length} files baselined)`
  );
  log(`[fs-sentinel] ignoring: ${ignoreList.join('  ')}`);

  // W1 on the hooks' route (2026-12-03, research/fix-watch-2026-12-03 W-D1, W-D2): with `rows: { beatMs }`, the
  // Sentinel's own watch rows in the event log: `started` now, a `tick` heartbeat every beatMs, `exited` at stop; each
  // names the folder by its real path (the hooks record theirs the same way, so the two match on every OS), and how
  // many folders it holds open (0: holding nothing). src/opon/watch/from-events.js reads them. Off unless asked for.
  const rows = opts.rows && Number.isInteger(opts.rows.beatMs) && opts.rows.beatMs > 0 ? opts.rows : null;
  let realRoot = root;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    /* a folder that cannot be resolved keeps its resolved path */
  }
  let rowFailed = false;
  function row(says, extra = {}) {
    try {
      append({ session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: TYPES.SENTINEL_WATCH, says, root: realRoot, watched_as: 'project', watchers: walker.watcherCount(), pid: process.pid, ...extra });
    } catch (err) {
      // A row that cannot be written leaves a gap the proof reads as unproven; the watch itself goes on.
      if (!rowFailed) log(`[fs-sentinel] a watch row could not be written (${err.message}); the time it covers reads as unproven`);
      rowFailed = true;
    }
  }
  let beat = null;
  if (rows) {
    row('started', { beat_ms: rows.beatMs, exclusions: ignoreList });
    beat = setInterval(() => row('tick'), rows.beatMs);
    if (beat.unref) beat.unref();
  }

  function stop(reason = 'stopped') {
    for (const t of pending.values()) clearTimeout(t);
    pending.clear();
    if (beat) {
      clearInterval(beat);
      beat = null;
      row('exited', { reason }); // before the walker closes, so it still names what the watch held
    }
    walker.close();
  }

  return { stop, walker, store, ignoreList, root };
}

// CLI entry: `node src/capture/fs-sentinel/index.js [root]`
function main() {
  const root = process.argv[2] || process.cwd();
  const sentinel = startSentinel({ root, verbose: true });

  const shutdown = () => {
    sentinel.stop();
    process.stderr.write('[fs-sentinel] stopped.\n');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { startSentinel, DEBOUNCE_MS };
