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
 *     sentence         one plain sentence for the report and the pages
 *     W3: skipped      { folder: changes } in the folders the Sentinel skips by design, this session's (its project
 *                      rows' last count less its first)
 *         git          { from, to, refs }: what .git's HEAD named at the session's first and last row, and the refs that
 *                      changed meanwhile; null when the rows name none
 *         skipped_edits  the agent's edits inside the project in a folder the Sentinel skips by design
 *         skipped_sentence  one sentence for them, or null when nothing there changed
 *     W2: outside      [{ folder, how: 'edited' | 'named', watched: 'followed' | 'memory' | 'extra' | null }]: each
 *                      folder outside the project the agent wrote in (a Glove edit there), or a command's text names
 *                      as a write target (a redirect, tee, touch, mkdir, or cp or mv's last word), in order
 *         outside_sentence  one sentence for them, or null when there is none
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
const posix = (p) => String(p).replace(/\\/g, '/');

/** The watches the rows describe, per folder. */
function spansOf(marks) {
  const roots = new Map();
  let rows = 0;
  for (const m of marks) {
    if (!isRow(m)) continue;
    rows++;
    const d = m.detail;
    const t = BigInt(m.mono_ns);
    if (!roots.has(d.root)) roots.set(d.root, { root: d.root, watched_as: null, spans: [], beats: 0, first: null, last: null });
    const r = roots.get(d.root);
    r.first = r.first || d;
    r.last = d;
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
      if (next && t > next.at) continue;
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

/** W3: this session's counts in the folders skipped by design, and .git's move, from the project's first and last row. */
function skippedOf(project) {
  if (!project) return { skipped: {}, git: null };
  const a = isObject(project.first.skipped) ? project.first.skipped : {};
  const b = isObject(project.last.skipped) ? project.last.skipped : {};
  const skipped = {};
  for (const k of Object.keys(b).sort()) {
    const n = (Number.isInteger(b[k]) ? b[k] : 0) - (Number.isInteger(a[k]) ? a[k] : 0);
    if (n > 0) skipped[k] = n;
  }
  const ga = isObject(project.first.git) ? project.first.git : null;
  const gb = isObject(project.last.git) ? project.last.git : null;
  if (!ga && !gb) return { skipped, git: null };
  const before = new Set(ga && Array.isArray(ga.refs) ? ga.refs : []);
  const refs = (gb && Array.isArray(gb.refs) ? gb.refs : []).filter((r) => !before.has(r));
  return { skipped, git: { from: ga && typeof ga.head === 'string' ? ga.head : null, to: gb && typeof gb.head === 'string' ? gb.head : null, refs } };
}

/** W2: the paths a command's text names as write targets: a redirect, tee, touch, mkdir, or cp or mv's last word. */
function writeTargets(text) {
  const out = [];
  for (const seg of String(text || '').split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^['"]+|['"]+$/g, ''));
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const redirect = /^[0-9]?>>?(.*)$/.exec(w);
      if (redirect) {
        const t = redirect[1] || words[i + 1];
        if (t) out.push(t);
      }
    }
    const prog = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    const args = words.slice(words.indexOf(prog) + 1).filter((w) => !w.startsWith('-') && !/^[0-9]?>/.test(w));
    if (['tee', 'touch', 'mkdir'].includes(prog)) out.push(...args.filter((w) => !w.startsWith('<')));
    if (['cp', 'mv'].includes(prog) && args.length >= 2) out.push(args[args.length - 1]);
  }
  return out.filter((p) => /^(\/|~\/|[A-Za-z]:[\\/])/.test(p) && !/^\/dev\//.test(p));
}

/** W2: each folder outside the project the agent wrote in, in order, with whether a row shows it watched. */
function outsideOf(root, marks, watches) {
  const out = new Map();
  const rootP = root === null ? null : posix(root).replace(/\/+$/, '');
  const outside = (p) => rootP === null || !(p === rootP || p.startsWith(rootP + '/'));
  const dirOf = (p) => p.slice(0, Math.max(p.lastIndexOf('/'), 1));
  const watchedAs = (folder) => {
    for (const w of watches) {
      if (w.watched_as === null || w.watched_as === 'project') continue;
      const r = posix(w.root).replace(/(.)\/+$/, '$1');
      if (w.watched_as === 'followed' ? folder === r : folder === r || folder.startsWith(r + '/')) return w.watched_as;
    }
    return null;
  };
  for (const m of marks) {
    if (!m || m.source !== 'hook' || !isObject(m.target)) continue;
    if (CHANGES.has(m.says) && m.target.kind === 'file' && m.target.outside && typeof m.target.path === 'string') {
      const folder = dirOf(posix(m.target.path));
      if (!out.has(folder) || out.get(folder).how === 'named') out.set(folder, { folder, how: 'edited', watched: watchedAs(folder) });
    } else if (m.says === 'exited' && m.target.kind === 'command') {
      for (const t of writeTargets(m.target.text)) {
        const p = posix(t);
        if (!outside(p)) continue;
        const folder = dirOf(p);
        if (!out.has(folder)) out.set(folder, { folder, how: 'named', watched: watchedAs(folder) });
      }
    }
  }
  return [...out.values()];
}

/**
 * `route` (2026-12-03, W-D4): 'intake' (the default) for a session the intake recorded; 'watch' for one recorded by the
 * hooks with the standalone Sentinel (`orunmila watch`; src/opon/watch/from-events.js). The rule is the same; three
 * sentences name that route's own way to a proof: no row, no project folder, and the outside-folder offer (intake only).
 */
function watchProof({ header, marks }, { route = 'intake' } = {}) {
  const root = header && typeof header.project_root === 'string' ? header.project_root : null;
  const exclusions = header && header.config && Array.isArray(header.config.exclusions) ? header.config.exclusions : [];
  const { rows, roots } = spansOf(marks || []);
  const project = root !== null ? roots.get(root) || [...roots.values()].find((r) => posix(r.root) === posix(root)) : null;
  const unproven = [];
  const skippedEdits = [];
  for (const m of marks || []) {
    if (!m || m.source !== 'hook' || !CHANGES.has(m.says) || !isObject(m.target) || m.target.kind !== 'file' || m.target.outside || typeof m.target.path !== 'string') continue;
    if (isIgnored(m.target.path, exclusions)) {
      skippedEdits.push(m.target.path);
      continue;
    }
    if (project && !watchedAt(project.spans, BigInt(m.mono_ns))) unproven.push(m.target.path);
  }
  // W-D11 (the cold verify of c08a831): on the watch route the rows are the event log's, from any time, not the
  // session's own, so a session whose only change was a command's (`echo > notes.txt`) read proven while no watcher
  // ran. A command can change files, so there each command the agent ran must fall in a watched time too.
  const watchRoute = route === 'watch';
  const unprovenCommands = [];
  if (watchRoute && project) {
    for (const m of marks || []) {
      if (!m || m.source !== 'hook' || m.says !== 'exited' || !isObject(m.target) || m.target.kind !== 'command') continue;
      if (!watchedAt(project.spans, BigInt(m.mono_ns))) unprovenCommands.push(String(m.target.text || '').trim().split(/\s+/)[0] || 'a command');
    }
  }
  const why = !project ? 'no_rows' : unproven.length || unprovenCommands.length ? 'edits_outside_watch' : null;
  const list = (a) => (a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', '));
  const beats = project ? project.beats : 0;
  const n = (k, one, many) => `${k} agent ${k === 1 ? one : many}`;
  const what = [unproven.length ? `${n(unproven.length, 'edit', 'edits')} inside the project` : null, unprovenCommands.length ? n(unprovenCommands.length, 'command', 'commands') : null].filter(Boolean).join(' and ');
  const whatList = [...unproven, ...unprovenCommands.map((c) => `the command ${c}`)];
  const several = unproven.length + unprovenCommands.length > 1;
  const sentence =
    why === 'no_rows' && watchRoute && root === null
      ? "Watcher: unproven: this session's record names no project folder (sessions recorded before the hooks recorded the working folder, or by an agent whose hooks give none), so no watch row can be matched to it. The hooks record it when the agent's payload gives it (Claude Code's does); keep orunmila watch running in the project folder while the agent works."
      : why === 'no_rows' && watchRoute
      ? "Watcher: unproven: no row in the record shows the Sentinel watching this session's project folder, so a change it did not record cannot be told from a change that did not happen. Keep orunmila watch running in the project folder while the agent works (with ORUNMILA_WATCH_ROWS=0 it writes no rows)."
      : why === 'no_rows'
      ? "Watcher: unproven: no row in this session's log shows the Sentinel watching its project folder, so a change it did not record cannot be told from a change that did not happen (sessions recorded before watch rows, or with ORUNMILA_WATCH_ROWS=0, have none)."
      : why === 'edits_outside_watch'
        ? `Watcher: unproven for ${what}: at ${several ? 'their times' : 'its time'} no row shows the Sentinel watching (${list(whatList)}).`
        : watchRoute
        ? `Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it or ran a command (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'} in the record).`
        : `Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'}).`;
  // W3: what changed where the Sentinel skips by design, this session, and the agent's edits there.
  const { skipped, git } = skippedOf(project);
  const parts = Object.entries(skipped).map(([k, n]) => {
    const g = k === '.git' && git ? [git.from && git.to && git.from !== git.to ? `HEAD ${git.from}, then ${git.to}` : git.to ? `HEAD ${git.to}` : null, git.refs.length ? `refs changed: ${list(git.refs)}` : null].filter(Boolean) : [];
    return `${k}/ ${n} ${n === 1 ? 'change' : 'changes'}${g.length ? ` (${g.join('; ')})` : ''}`;
  });
  const edits = skippedEdits.length ? ` The agent edited ${skippedEdits.length} ${skippedEdits.length === 1 ? 'file' : 'files'} in them, which the Glove recorded: ${list(skippedEdits)}.` : '';
  const skippedSentence = parts.length || edits ? `Skipped by design (the Sentinel does not look inside these folders; it counts the changes there): ${parts.length ? parts.join(', ') : 'no change counted'}.${edits}` : null;
  // W2: the folders outside the project the agent wrote in, watched or not.
  const outside = outsideOf(root, marks || [], [...roots.values()]);
  const word = (o) => (o.how === 'named' ? "named as a write target in a command's text, not seen written; " : '') + (o.watched ? `watched: ${o.watched}` : 'not watched');
  const offer = watchRoute
    ? " A folder outside the project is watched only for sessions the intake records, and only if you choose: orunmila install --intake, then orunmila install --with-follow-outside (and --with-watch-memory for the agent's memory folder)."
    : " A folder outside the project is watched only if you choose: orunmila install --with-follow-outside (and --with-watch-memory for the agent's memory folder).";
  const outsideSentence = outside.length
    ? `Outside the project the agent wrote in ${outside.length} ${outside.length === 1 ? 'folder' : 'folders'}: ${outside.map((o) => `${o.folder} (${word(o)})`).join(', ')}.${outside.some((o) => !o.watched) ? offer : ''}`
    : null;
  return {
    route: watchRoute ? 'watch' : 'intake',
    rows,
    roots: [...roots.values()].map((r) => ({ root: r.root, watched_as: r.watched_as, spans: r.spans.length, beats: r.beats })),
    proven: why === null,
    why,
    unproven_edits: unproven,
    unproven_commands: unprovenCommands,
    skipped,
    git,
    skipped_edits: skippedEdits,
    sentence,
    skipped_sentence: skippedSentence,
    outside,
    outside_sentence: outsideSentence,
  };
}

/**
 * R3d-1 (F1, fix round 3d): the one rule every surface applies to a verdict (the report, the pages' judge line, the
 * trailer): `clean` is `unproven` unless the watch is proven; no watch read (null or undefined) is not proven (W1).
 */
function provenVerdict(verdict, watch) {
  return verdict === 'clean' && !(watch && watch.proven === true) ? 'unproven' : verdict;
}

module.exports = { watchProof, isRow, writeTargets, provenVerdict };
