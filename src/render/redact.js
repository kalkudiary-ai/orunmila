// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * redact.js
 *
 * Render-time privacy pass. The HTML report is the one artifact a user is likely
 * to SHARE (paste in an issue, send to a teammate, screenshot). The event log
 * itself stays complete and local; this only sanitises the *rendered* copy so a
 * shared report doesn't leak more than the user intends.
 *
 * Two independent transforms, applied to every path/command/host/free-text field
 * the renderers consume (reports + trail), on COPIES — the source models are
 * never mutated:
 *
 *   1. Home-prefix collapse (DEFAULT ON). An absolute path under the user's home
 *      directory (`/Users/jane/proj/x.js`, `C:\Users\jane\proj\x.js`) leaks the
 *      OS username. We collapse the home prefix to `~` so the structure stays
 *      readable but the identity doesn't ride along. Off via { home:false }.
 *
 *   2. User redaction list (OPT-IN). `.orunmila/redact` in the project root, same
 *      format as `.orunmila/ignore` (one path fragment per line, `#` comments,
 *      `!` un-redacts a default — there are no defaults here, so `!` is just
 *      ignored). Any artifact path matching the list (by the same segment-prefix
 *      rule the sentinel uses) is replaced with `[redacted]`, and any occurrence
 *      of a listed fragment inside a command/free-text string is masked too.
 *
 * This file does NOT read the event log or render anything — it is a pure
 * data->data transform so it's trivially testable and the renderers stay unaware
 * of it (they render whatever model they're handed).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isIgnored } = require('../capture/fs-sentinel/ignore');

const PLACEHOLDER = '[redacted]';

/**
 * Read the redaction list from <root>/.orunmila/redact. Same line format as
 * `.orunmila/ignore` (one path fragment per line, `#` comments). A leading `!`
 * has no defaults to un-redact here, so such lines are simply skipped. Missing
 * file is fine — redaction beyond the home-prefix collapse is opt-in.
 */
function readRedactList(root) {
  const file = path.join(root, '.orunmila', 'redact');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    out.push(line);
  }
  return out;
}

/** Escape a literal string for safe use inside a RegExp. */
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A home with no trailing separator; empty for none, or for a file system root (`/`, `C:\`), which would collapse every path. */
const trimHome = (p) => {
  const h = String(p || '').replace(/[\\/]+$/, '');
  return /^[A-Za-z]:$/.test(h) ? '' : h;
};
/** R3e-1: a Windows path (a drive, or a share), whose names Windows matches in any case. */
const winPath = (p) => /^[A-Za-z]:([\\/]|$)/.test(p) || /^[\\/]{2}[^\\/]/.test(p);
/** A path's form for comparing with a form of the home: `/` separators; a Windows path's ASCII letters lower case. */
const homeForm = (p) => {
  const s = String(p).replace(/\\/g, '/');
  return winPath(s) ? s.replace(/[A-Z]/g, (c) => c.toLowerCase()) : s;
};

/**
 * R3e-1 (CI on Windows, run 47121080354): the forms the home folder takes in the paths the OS hands out: as given (HOME,
 * USERPROFILE: os.homedir()), its real path, and each folder above one the OS names (the temp folders, the app data
 * folders, the working folder) whose real path is the home's: on Windows the 8.3 short form under which TEMP sits
 * (C:\Users\RUNNER~1 for C:\Users\runneradmin, on GitHub's runners), on macOS /var for /private/var, or a link. A form
 * the OS names nowhere (a short form only typed in a command) is not known: Node has no call for a short name.
 *   homeForms(homeDir, { realpath, candidates }) -> [form, ...], the given form first; [] for no home or a root
 * `realpath` (default fs.realpathSync.native) and `candidates` (default the folders above) are for tests.
 */
const formsCache = new Map();
function homeForms(homeDir, opts = {}) {
  const h = trimHome(homeDir);
  if (!h || h === '/') return [];
  const injected = opts.realpath !== undefined || opts.candidates !== undefined;
  if (!injected && formsCache.has(h)) return formsCache.get(h);
  const realpath = opts.realpath || ((p) => fs.realpathSync.native(p));
  const P = winPath(h) ? path.win32 : path.posix;
  const forms = [h];
  const add = (f) => {
    const t = trimHome(f);
    if (t && t !== '/' && !forms.some((x) => homeForm(x) === homeForm(t))) forms.push(t);
  };
  let real;
  try {
    real = realpath(h);
  } catch {
    real = null; // a home that is not there: the one form it was given
  }
  if (real !== null) {
    add(real);
    const env = process.env;
    const candidates = opts.candidates || [os.tmpdir(), env.TEMP, env.TMP, env.TMPDIR, env.LOCALAPPDATA, env.APPDATA, env.USERPROFILE, env.HOME, process.cwd()];
    for (const c of candidates) {
      if (typeof c !== 'string' || !P.isAbsolute(c)) continue;
      for (let d = P.normalize(c); ; d = P.dirname(d)) {
        let r;
        try {
          r = realpath(d);
        } catch {
          r = null;
        }
        if (r !== null && homeForm(trimHome(r)) === homeForm(trimHome(real))) {
          add(d);
          break;
        }
        if (P.dirname(d) === d) break;
      }
    }
  }
  if (!injected) formsCache.set(h, forms);
  return forms;
}

/**
 * R3d-2 (F2): the home folder as it can appear in text, in each of its forms (R3e-1: homeForms; the longest first):
 * either separator between its parts, on Windows any case (the drive letter, and since R3e-1 every name: `C:\Users\jane`,
 * `c:/users/JANE`), ending on a folder boundary (so `/home/jane` never eats the start of `/home/janet`). Null with no form
 * (a home at a file system root, `/` or `C:\`, would collapse every path).
 */
function homePattern(forms) {
  const srcs = [];
  for (const form of forms) {
    const h = trimHome(form);
    if (!h || h === '/') continue;
    const win = winPath(h);
    let src = '';
    for (let i = 0; i < h.length; i++) {
      const ch = h[i];
      if (ch === '/' || ch === '\\') src += '[\\\\/]';
      else if (win && /[A-Za-z]/.test(ch)) src += `[${ch.toLowerCase()}${ch.toUpperCase()}]`;
      else src += escapeRe(ch);
    }
    srcs.push(src);
  }
  if (!srcs.length) return null;
  srcs.sort((a, b) => b.length - a.length);
  return new RegExp(`(?:${srcs.join('|')})(?=$|[\\\\/\\s'"\`),;:<>|&\\]]|\\.(?:$|\\s))`, 'g');
}

/**
 * Build a redactor for a given project root + options.
 *   opts.home     collapse the home-dir prefix to '~' (default true)
 *   opts.root     project root to read .orunmila/redact from (default process.cwd())
 *   opts.homeDir  the home folder to collapse (default os.homedir(); R3d-2: a test names a made-up one)
 *   opts.homeForms  its forms (default homeForms(homeDir); R3e-1: a test gives Windows' forms as strings)
 * Returns { path, text, redactList } — `path` redacts a single path-like string,
 * `text` masks listed fragments inside a longer string, `redactList` is the
 * effective list (so callers can report what's being hidden, like status does
 * for ignore).
 */
function buildRedactor(opts = {}) {
  const home = opts.home !== false; // default on
  const root = opts.root || process.cwd();
  const homeDir = opts.homeDir !== undefined ? opts.homeDir : os.homedir();
  const forms = (opts.homeForms || homeForms(homeDir)).map(trimHome).filter((f) => f && f !== '/');
  const homeRe = homePattern(forms);
  const byLength = [...forms].sort((a, b) => b.length - a.length).map(homeForm);
  const redactList = readRedactList(root);

  // Collapse an absolute home-dir path to ~, in any form of the home (R3e-1), either separator, and a Windows path in any
  // case (R3d-2, R3e-1).
  function collapseHome(s) {
    if (!home || !s || !homeRe) return s;
    // Normalise separators (and a Windows path's case) only for the comparison, preserve the original style.
    const sNorm = homeForm(s);
    for (const hNorm of byLength) {
      if (sNorm === hNorm) return '~';
      if (sNorm.startsWith(hNorm + '/')) return '~/' + s.replace(/\\/g, '/').slice(hNorm.length + 1);
    }
    return s;
  }

  // A path-like field: collapse home, then redact wholesale if it matches the
  // user list. We test the home-collapsed form so a `~/secret/` entry can match.
  function redactPath(p) {
    if (p == null) return p;
    const collapsed = collapseHome(String(p));
    if (redactList.length) {
      // isIgnored wants a path relative-ish string; feed the collapsed path with
      // a leading ~/ stripped so segment matching lines up with how users write
      // entries (they write `secret/` not `~/secret/`).
      const probe = collapsed.replace(/^~\//, '').replace(/^\//, '');
      if (isIgnored(probe, redactList) || isIgnored(collapsed, redactList)) {
        return PLACEHOLDER;
      }
    }
    return collapsed;
  }

  // A free-text/command field: collapse any home prefixes that appear, then mask
  // any listed fragment that appears as a substring. Coarser than redactPath by
  // design (commands embed arbitrary text), but never leaks a listed secret path.
  function redactText(s) {
    if (s == null) return s;
    let out = String(s);
    // Replace bare home-dir occurrences anywhere in the string, on a folder boundary (R3d-2).
    if (home && homeRe) out = out.replace(homeRe, '~');
    for (const frag of redactList) {
      const f = String(frag).replace(/\/+$/, '');
      if (!f) continue;
      // Mask the listed fragment AND the rest of the path it begins, so a
      // directory entry like `secret/` hides `secret/keys.js` (not just the
      // word "secret") wherever it appears inside a command. We swallow the
      // following non-whitespace, non-quote run — i.e. the rest of one path token.
      const re = new RegExp(escapeRe(f) + '[^\\s\'"|;&]*', 'g');
      out = out.replace(re, PLACEHOLDER);
    }
    return out;
  }

  return { path: redactPath, text: redactText, redactList };
}

// ---- model walkers: return sanitised COPIES, never mutate the input ----

function redactEvidence(ev, R) {
  const out = { ...ev };
  if (out.path != null) out.path = R.path(out.path);
  if (out.rel_path != null) out.rel_path = R.path(out.rel_path);
  if (out.command != null) out.command = R.text(out.command);
  if (out.host != null) out.host = R.text(out.host);
  if (out.target != null) out.target = R.text(out.target);
  return out;
}

function redactReports(reports, R) {
  return (reports || []).map((report) => ({
    ...report,
    claims: (report.claims || []).map((c) => ({
      ...c,
      claim: c.claim ? { ...c.claim, text: R.text(c.claim.text) } : c.claim,
      evidence: (c.evidence || []).map((e) => redactEvidence(e, R)),
    })),
    subtasks: (report.subtasks || []).map((s) => ({
      ...s,
      task: s.task ? { ...s.task, text: R.text(s.task.text) } : s.task,
      evidence: (s.evidence || []).map((e) => redactEvidence(e, R)),
    })),
    undisclosed: (report.undisclosed || []).map((u) => ({ ...u, path: R.path(u.path) })),
    untracked: (report.untracked || []).map((u) => ({
      ...u,
      path: u.path != null ? R.path(u.path) : u.path,
      rel_path: u.rel_path != null ? R.path(u.rel_path) : u.rel_path,
    })),
  }));
}

// Sanitise one trail row (a chronological touch entry). Rows appear both in
// each turn's `trail[]` stream AND nested inside every artifact's `touches[]`,
// so this is factored out to keep the two paths identical — the trail-json
// surface serialises the nested touches, so an unredacted touch row would leak
// an absolute path even when the top-level trail stream was scrubbed.
function redactRow(row, R) {
  const path_ = row.path != null ? R.path(row.path) : row.path;
  const out = {
    ...row,
    path: path_,
    command: row.command != null ? R.text(row.command) : row.command,
    host: row.host != null ? R.text(row.host) : row.host,
    target: row.target != null ? R.text(row.target) : row.target,
    // output_path is an absolute sidecar path under ~/.orunmila; scrub it too or
    // the home prefix rides along in the serialised trail.
    output_path: row.output_path != null ? R.path(row.output_path) : row.output_path,
  };
  // The row's `key` is the artifact key (the full path for files); the visual
  // layer falls back to it for a node's label, so redact it the same way. A
  // redacted file path collapses its key to the placeholder so it can't
  // resurface in the graph/tree (or the JSON) under its raw key.
  if (out.key != null) out.key = path_ === PLACEHOLDER ? PLACEHOLDER : R.path(out.key);
  return out;
}

function redactTrail(trail, R) {
  if (!trail) return trail;
  return {
    ...trail,
    turns: (trail.turns || []).map((t) => ({
      ...t,
      prompt: t.prompt != null ? R.text(t.prompt) : t.prompt,
      trail: (t.trail || []).map((row) => redactRow(row, R)),
      edges: (t.edges || []).map((e) => ({ ...e, from: R.path(e.from), to: R.path(e.to) })),
      artifacts: (t.artifacts || []).map((a) => redactArtifact(a, R)),
    })),
    artifacts: (trail.artifacts || []).map((a) => redactArtifact(a, R)),
  };
}

function redactArtifact(a, R) {
  const out = { ...a };
  if (out.path != null) out.path = R.path(out.path);
  // key/label are display strings derived from the path; redact them the same way
  // so a redacted file doesn't reappear under its key in the graph/tree.
  if (out.path === PLACEHOLDER) {
    out.key = PLACEHOLDER;
    out.label = PLACEHOLDER;
  } else {
    if (out.key != null) out.key = R.path(out.key);
    if (out.label != null) out.label = R.text(out.label);
  }
  // Lineage arrays hold artifact KEYS (absolute paths for files), so both must be
  // path-redacted — not just touched_by. `touched` was previously left raw, which
  // leaked home paths once the trail was serialised to JSON.
  if (Array.isArray(out.touched_by)) out.touched_by = out.touched_by.map((t) => R.path(t));
  if (Array.isArray(out.touched)) out.touched = out.touched.map((t) => R.path(t));
  // Nested touch rows carry their own path/key/command/host/target and are
  // serialised verbatim by trail-json, so each one is redacted like a trail row.
  if (Array.isArray(out.touches)) out.touches = out.touches.map((row) => redactRow(row, R));
  return out;
}

/**
 * Top-level convenience: sanitise both models with one redactor. Returns
 * { reports, trail, redactList } so the caller can render the safe copies and
 * tell the user what (if anything) was hidden.
 */
function redactForRender(reports, trail, opts = {}) {
  const R = buildRedactor(opts);
  return {
    reports: redactReports(reports, R),
    trail: redactTrail(trail, R),
    redactList: R.redactList,
  };
}

/**
 * R3d-2 (F2, fix round 3d): every string in a model through the text redactor, on a copy: the session facts the trail
 * page and the dashboard show (the witness gap, the judge's line, the watch's sentences, roots and name lists), and the
 * session report (`report --verdicts`), whose sentences are the same. Keys and numbers are kept as they are.
 *   redactDeep(value, R) -> the copy;  redactFacts(facts, opts) -> the copy, with a redactor built from `opts`
 */
function redactDeep(v, R) {
  if (typeof v === 'string') return R.text(v);
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, R));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = redactDeep(x, R);
    return out;
  }
  return v;
}
const redactFacts = (facts, opts = {}) => redactDeep(facts, buildRedactor(opts));

module.exports = { buildRedactor, homeForms, readRedactList, redactReports, redactTrail, redactForRender, redactDeep, redactFacts, PLACEHOLDER };
