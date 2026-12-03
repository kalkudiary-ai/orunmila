// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/proof.js — W1 (fix round 3, 2026-12-02): whether a session's own log proves the Sentinel was
 * watching. The intake writes the Sentinel's watch rows (src/opon/intake/router.js): `started` when it begins watching
 * a folder for the session, a `tick` heartbeat every `beat_ms`, `exited` when it stops; each names the folder
 * (`detail.root`) and how many folders the watch holds (`detail.watchers`). Plain code over the marks (no clock, no
 * file system), so every page and the report read one answer.
 *
 *   watchProof({ header, marks }) -> {
 *     rows             how many watch rows the log holds
 *     roots            [{ root, watched_as, spans, beats }], one per folder the rows name, in the order first seen
 *     proven           true when a row shows the project folder watched and every agent edit inside the project
 *                      (a Glove file change, not in a folder the Sentinel skips by design) fell in a watched time
 *     why              null, 'no_rows' (no row for the project folder) or 'edits_outside_watch'
 *     unproven_edits   the paths of those edits at a time no row shows watched, in order
 *     skipped_edits    the agent's edits inside the project in a folder the Sentinel skips by design (W3)
 *     sentence         one plain sentence for the report and the pages
 *   }
 *
 * A time is watched when it falls between two rows of one watch no more than twice its heartbeat interval plus 5 s
 * apart, the earlier row saying the watch held at least one folder; or after a watch's last row with no end row yet,
 * within that same allowance. A watch's end row closes it.
 */

const { isIgnored } = require('../../capture/fs-sentinel/ignore');

const NS_PER_MS = 1000000n;
const SLACK_MS = 5000;
const CHANGES = new Set(['created', 'modified', 'deleted']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRow = (m) => m && m.source === 'process' && isObject(m.target) && m.target.kind === 'process' && m.target.name === 'sentinel' && isObject(m.detail) && typeof m.detail.root === 'string';

/** The watches the rows describe, per folder. */
function spansOf(marks) {
  const roots = new Map();
  let rows = 0;
  for (const m of marks) {
    if (!isRow(m)) continue;
    rows++;
    const d = m.detail;
    const t = BigInt(m.mono_ns);
    if (!roots.has(d.root)) roots.set(d.root, { root: d.root, watched_as: null, spans: [], beats: 0 });
    const r = roots.get(d.root);
    const open = r.spans.length && !r.spans[r.spans.length - 1].ended ? r.spans[r.spans.length - 1] : null;
    if (m.says === 'started' || !open) {
      if (open) open.ended = true; // a new start ends the one before it
      r.spans.push({ beatNs: BigInt(Number.isInteger(d.beat_ms) && d.beat_ms > 0 ? d.beat_ms : 60000) * NS_PER_MS, points: [], ended: false });
      if (m.says === 'started' && r.watched_as === null && typeof d.watched_as === 'string') r.watched_as = d.watched_as;
    }
    const span = r.spans[r.spans.length - 1];
    span.points.push({ at: t, holds: !(Number.isInteger(d.watchers) && d.watchers === 0) });
    if (m.says === 'tick') r.beats++;
    if (m.says === 'exited') span.ended = true;
  }
  return { rows, roots };
}

/** Whether time `t` falls in a watched time of one of `spans`. */
function watchedAt(spans, t) {
  for (const s of spans) {
    const allow = 2n * s.beatNs + BigInt(SLACK_MS) * NS_PER_MS;
    const p = s.points;
    if (!p.length || t < p[0].at) continue;
    for (let i = 0; i < p.length; i++) {
      const next = p[i + 1];
      if (next ? t > next.at : false) continue;
      if (!p[i].holds) break;
      if (next) {
        if (next.at - p[i].at <= allow) return true;
        break;
      }
      if (!s.ended && t - p[i].at <= allow) return true;
      if (s.ended && t === p[i].at) return true;
      break;
    }
  }
  return false;
}

const posix = (p) => String(p).replace(/\\/g, '/');

function watchProof({ header, marks }) {
  const root = header && typeof header.project_root === 'string' ? header.project_root : null;
  const exclusions = header && header.config && Array.isArray(header.config.exclusions) ? header.config.exclusions : [];
  const { rows, roots } = spansOf(marks || []);
  const project = root !== null ? roots.get(root) || [...roots.values()].find((r) => posix(r.root) === posix(root)) : null;
  const unproven = [];
  const skipped = [];
  for (const m of marks || []) {
    if (!m || m.source !== 'hook' || !CHANGES.has(m.says) || !isObject(m.target) || m.target.kind !== 'file' || m.target.outside || typeof m.target.path !== 'string') continue;
    if (isIgnored(m.target.path, exclusions)) {
      skipped.push(m.target.path);
      continue;
    }
    if (project && !watchedAt(project.spans, BigInt(m.mono_ns))) unproven.push(m.target.path);
  }
  const why = !project ? 'no_rows' : unproven.length ? 'edits_outside_watch' : null;
  const list = (a) => (a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', '));
  const beats = project ? project.beats : 0;
  const sentence =
    why === 'no_rows'
      ? "Watcher: unproven: no row in this session's log shows the Sentinel watching its project folder, so a change it did not record cannot be told from a change that did not happen (sessions recorded before watch rows, or with ORUNMILA_WATCH_ROWS=0, have none)."
      : why === 'edits_outside_watch'
        ? `Watcher: unproven for ${unproven.length} agent ${unproven.length === 1 ? 'edit' : 'edits'} inside the project: at ${unproven.length === 1 ? 'its time' : 'their times'} no row shows the Sentinel watching (${list(unproven)}).`
        : `Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'}).`;
  return { rows, roots: [...roots.values()].map((r) => ({ root: r.root, watched_as: r.watched_as, spans: r.spans.length, beats: r.beats })), proven: why === null, why, unproven_edits: unproven, skipped_edits: skipped, sentence };
}

module.exports = { watchProof, isRow };
