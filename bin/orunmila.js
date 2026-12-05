#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const eventlog = require('../src/store/eventlog');
const legacy = require('../src/store/legacy');
const { loadReport, listSessionReports } = require('../src/reconcile');
const {
  rescoreAll,
  listArchives,
  loadArchivedReport,
  listArchivedSessionReports,
  KEYS: RESCORE_KEYS,
} = require('../src/reconcile/rescore');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { redactForRender } = require('../src/render/redact');
const { renderJson } = require('../src/render/json');
const { renderTrailJson } = require('../src/render/trail-json');
const feedback = require('../src/feedback');
const { trailForSession } = require('../src/trail');
const transcript = require('../src/capture/transcript');
const { startSentinel } = require('../src/capture/fs-sentinel');
const { effectiveIgnore } = require('../src/capture/fs-sentinel/ignore');
const { getAdapter, listAgents, configPath } = require('../src/capture/agents');
const { computeStats, formatStats } = require('../src/stats');

const args = process.argv.slice(2);
const cmd = args[0];

function flag(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

// Claude Code's settings.json hook shape: { hooks: { EventName: [{matcher, hooks:[{type,command}]}] } }
function mergeClaudeHook(settings, eventName, matcher, command) {
  settings.hooks = settings.hooks || {};
  settings.hooks[eventName] = settings.hooks[eventName] || [];
  const already = settings.hooks[eventName].some(
    (entry) => entry.matcher === matcher && (entry.hooks || []).some((h) => h.command === command)
  );
  if (already) return;
  settings.hooks[eventName].push({ matcher, hooks: [{ type: 'command', command }] });
}

/**
 * PM3 (LD291): the script a hook command runs, when it is one of Orunmila's (by its basename), read from the command's
 * words with their quotes taken off; and every command hook in a settings object whose script is not there (a package
 * runner's cache cleared, a copy moved), as [{ event, script }]. Such a hook runs nothing, so it records nothing.
 */
const ORUNMILA_SCRIPTS = ['orunmila-start.js', 'user-prompt-submit.js', 'pre-tool-use.js', 'post-tool-use.js', 'stop.js', 'law-gate.js', 'intake-send.js', 'connector.js'];
/** The command's words, quotes taken off, and the index of the first that names one of Orunmila's scripts (or -1). */
function scriptOf(command) {
  const words = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(command)))) words.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return { words, at: words.findIndex((w) => ORUNMILA_SCRIPTS.includes(path.basename(w))) };
}
/**
 * F28 (Phase 7, EU2): the script a hook runs, as a `/`-separated path inside this copy (`root`), when the hook names
 * one of this copy's own files directly, as an earlier version's install wrote it (`node "<package>/src/...js"`);
 * otherwise null. Paths are compared after resolving links, so a global folder reached through a link still matches.
 */
function ownScript(command, root) {
  const { words, at } = scriptOf(command);
  if (at < 0 || !path.isAbsolute(words[at])) return null;
  let rel;
  try {
    rel = path.relative(fs.realpathSync(root), fs.realpathSync(words[at]));
  } catch {
    return null;
  }
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? { rel: rel.split(path.sep).join('/'), rest: words.slice(at + 1) } : null;
}
function missingHookScripts(settings) {
  const { starterTarget, STARTER } = require('../src/runtime/install');
  const out = [];
  for (const [event, entries] of Object.entries((settings && settings.hooks) || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      // F24: Claude Code nests { type: 'command', command } under each entry's hooks; Cursor lists { command } itself.
      const list = entry && Array.isArray(entry.hooks) ? entry.hooks : entry && typeof entry.command === 'string' ? [{ type: 'command', command: entry.command }] : [];
      for (const h of list) {
        if (!h || h.type !== 'command') continue;
        const { words, at } = scriptOf(h.command);
        const s = at >= 0 ? words[at] : null;
        if (!s || !path.isAbsolute(s)) continue;
        if (!fs.existsSync(s)) out.push({ event, script: s });
        else if (path.basename(s) === STARTER) {
          // PM2b (LD331): the starter is there; the script it runs is the current version's.
          const t = starterTarget(s, words[at + 1]);
          if (!t.ok) out.push({ event, script: t.file });
        }
      }
    }
  }
  return out;
}

// The four purpose-named Claude-Code capture scripts. We detect an existing
// install by SCRIPT BASENAME (not full command string) so that a second install
// pointing at a DIFFERENT copy of orunmila (e.g. ~/.claude/orunmila/... vs
// tools/orunmila/...) is caught. Two live registrations double every captured
// event and double-bump the turn counter — the dual-install corruption — so the
// basename match is the guard, not the exact path.
const CLAUDE_HOOK_BASENAMES = [
  'user-prompt-submit.js',
  'pre-tool-use.js',
  'post-tool-use.js',
  'stop.js',
];

// Find any already-registered orunmila capture hook in a Claude settings object,
// matched by script basename. Returns [{ event, command }] for each one found so
// the caller can tell the user exactly WHERE the existing install lives.
function findExistingClaudeHooks(settings) {
  const found = [];
  const hooks = (settings && settings.hooks) || {};
  for (const [eventName, entries] of Object.entries(hooks)) {
    for (const entry of entries || []) {
      for (const h of (entry && entry.hooks) || []) {
        const cmd = h && h.command ? String(h.command) : '';
        if (CLAUDE_HOOK_BASENAMES.some((b) => cmd.includes(b))) {
          found.push({ event: eventName, command: cmd });
        }
      }
    }
  }
  return found;
}

// The Closeout Gate's single hook script. Detected separately from capture so
// the CLI can report the two lenses independently — someone can hold either one
// without the other, and "is the gate on?" must be answerable without guessing.
const GATE_HOOK_BASENAME = 'law-gate.js';

// The events the intake's router reads (slice B1d), each sent by intake-send.js (LD133).
const INTAKE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd'];
// H2 (LD140): which of them go over Claude Code's HTTP hooks, and which keep the command sender.
const INTAKE_HTTP_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];
const INTAKE_COMMAND_EVENTS = ['SessionStart', 'PostToolUseFailure', 'SessionEnd'];

// Find the registered Closeout Gate hook, if any. Same basename strategy as
// findExistingClaudeHooks: a gate pointing at a different copy of orunmila is
// still a gate.
function findExistingGateHooks(settings) {
  const found = [];
  const hooks = (settings && settings.hooks) || {};
  for (const [eventName, entries] of Object.entries(hooks)) {
    for (const entry of entries || []) {
      for (const h of (entry && entry.hooks) || []) {
        const c = h && h.command ? String(h.command) : '';
        if (c.includes(GATE_HOOK_BASENAME)) found.push({ event: eventName, command: c });
      }
    }
  }
  return found;
}

// THE TWO LENSES. Orunmila is one tool with two jobs, and which job a team
// wants is genuinely not predictable — some want the record, some want the
// refusal, and the ones who want both want to turn them on separately. So the
// split is structural here, not a line in the README: each lens has its own
// install path, its own uninstall, and its own row in `orunmila lenses`.
const LENSES = {
  'stain-map': {
    name: 'The Stain Map',
    verb: 'observes',
    one_line: 'Records everything the agent touched, then checks its story against the evidence.',
    refuses: false,
    agents: 'all supported agents',
    install: 'orunmila install',
  },
  'closeout-gate': {
    name: 'The Closeout Gate',
    verb: 'refuses',
    one_line: "Stops a turn ending on a claim the turn's own evidence does not support.",
    refuses: true,
    agents: 'claude-code and cursor',
    install: 'orunmila install --with-gate',
  },
  // BJ1 (LD326): the judge, an install option, off by default (O: "not everyone will appreciate the feature").
  babalawo: {
    name: 'The Babaláwo',
    verb: 'judges',
    one_line: "Judges each session's sealed record at its closeout: Clean, Look at this or Violation, with the reason.",
    refuses: false,
    agents: 'claude-code (through the intake)',
    install: 'orunmila install --with-judge',
  },
};

/**
 * Which lenses are actually registered, and where. Reads the agent's own config
 * file rather than inferring from anything orunmila wrote down, because the
 * user may have edited it by hand — and a lens report that trusts its own notes
 * instead of the config is exactly the kind of claim this project exists to
 * distrust.
 */
function lensState({ agentId = 'claude-code', global = false } = {}) {
  const adapter = getAdapter(agentId);
  if (!adapter) return null;
  const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
  const settings = readJson(p, null);
  if (settings === null) {
    return { configPath: p, exists: false, stainMap: [], gate: [], adapter };
  }
  // Non-claude agents register capture through connector.js; detect either shape.
  const captureHooks = adapter.id === 'claude-code'
    ? findExistingClaudeHooks(settings)
    : (JSON.stringify(settings).includes('connector.js') ? [{ event: '(connector)', command: 'connector.js' }] : []);
  return {
    configPath: p,
    exists: true,
    stainMap: captureHooks,
    gate: adapter.id === 'claude-code' ? findExistingGateHooks(settings) : adapter.id === 'cursor' ? findCursorGateHooks(settings) : [],
    adapter,
  };
}

// Claude Code keeps its four purpose-named scripts (its hook system wants one
// command per event and they're the test entry points). Every other agent maps
// each of its own event names to `connector.js <agent> <phase>`.
//
// Returns { installed: boolean }. Refuses (installed:false) rather than adding a
// second registration when an orunmila hook already exists in this settings file
// — silently skipping would hide the dual-install; we print where it was found.
/**
 * PM2b (LD331): Orunmila's home, and the hook command for one of its scripts: through the starter in the home, which
 * runs the version `install` copied there (src/runtime/install.js), never a path inside the copy that ran `install`.
 */
const orunmilaHome = () => process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
const hookFor = (rel) => require('../src/runtime/install').hookCommand(orunmilaHome(), rel);

function installClaudeCode(root, p, { tolerateExisting = false } = {}) {
  const settings = readJson(p, {});
  const existing = findExistingClaudeHooks(settings);
  if (existing.length) {
    // Two live capture registrations double every event and double-bump the
    // turn counter, so a duplicate is always refused. But WHY the caller is
    // here decides how alarming that should sound: someone running
    // `install --with-gate` over an existing Stain Map is about to get exactly
    // what they asked for, and telling them to "remove the existing
    // registration first" is wrong advice for a run that is going to succeed.
    // So the refusal only speaks when the caller has nothing else to offer.
    if (!tolerateExisting) {
      console.error(`Refusing to install: an existing orunmila capture hook is already registered in ${p}.`);
      console.error('Two live registrations double every captured event and double-bump the turn counter (the dual-install corruption).');
      console.error('Found:');
      for (const e of existing) console.error(`  [${e.event}] ${e.command}`);
      console.error('Remove the existing registration first (or point it at this copy) before installing again.');
    }
    return { installed: false, existing };
  }
  // The starter's path is quoted (hookCommand): it can contain spaces (e.g.
  // C:\Users\Jane Doe\...) and, on Windows, backslash separators. Both are safe
  // inside double quotes for the shell that runs the hook command on every platform.
  const s = (name) => hookFor(`src/capture/claude-code/${name}`);
  mergeClaudeHook(settings, 'UserPromptSubmit', '*', s('user-prompt-submit.js'));
  mergeClaudeHook(settings, 'PreToolUse', 'Write|Edit|MultiEdit', s('pre-tool-use.js'));
  mergeClaudeHook(settings, 'PostToolUse', '*', s('post-tool-use.js'));
  mergeClaudeHook(settings, 'PostToolUseFailure', '*', s('post-tool-use.js'));
  mergeClaudeHook(settings, 'Stop', '*', s('stop.js'));
  fs.writeFileSync(p, JSON.stringify(settings, null, 2));
  return { installed: true };
}

// Antigravity: { "orunmila": { "EventName": [{ "matcher": "...", "hooks": [{ "type": "command", "command": "..." }] }] } }
function installAntigravity(adapter, root, p) {
  const settings = readJson(p, {});
  settings.orunmila = settings.orunmila || {};
  for (const [phase, eventName] of Object.entries(adapter.events)) {
    const matcher = phase === 'preTool' ? (adapter.preToolMatcher || '*') : '*';
    settings.orunmila[eventName] = [
      { matcher, hooks: [{ type: 'command', command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` }] },
    ];
  }
  fs.writeFileSync(p, JSON.stringify(settings, null, 2));
}

// CU1: Cursor reads { version: 1, hooks: { <event>: [{ command }] } } (its docs, and measured on its command-line
// agent 2026.11.22). Each of Orunmila's entries, in either the list form or the one string an earlier install wrote, is
// taken out of every event, the user's own entries kept, and one entry per measured event added.
function installCursor(adapter, root, p) {
  const settings = readJson(p, {});
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  const ours = (c) => scriptOf(c).words.some((w) => path.basename(w) === 'connector.js');
  for (const ev of Object.keys(hooks)) {
    const v = hooks[ev];
    const kept = typeof v === 'string' ? (ours(v) ? [] : [{ command: v }]) : (Array.isArray(v) ? v.filter((h) => !(h && ours(h.command))) : v);
    if (Array.isArray(kept) && !kept.length) delete hooks[ev];
    else hooks[ev] = kept;
  }
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const ev of [].concat(eventNames)) {
      hooks[ev] = (Array.isArray(hooks[ev]) ? hooks[ev] : []).concat([{ command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` }]);
    }
  }
  settings.version = settings.version || 1;
  settings.hooks = hooks;
  fs.writeFileSync(p, JSON.stringify(settings, null, 2));
}

// CG1 (LD394): the Closeout Gate's two Cursor hooks, by the script they run (src/capture/cursor/law-gate.js).
const isCursorGate = (c) => {
  const { words, at } = scriptOf(c);
  return at >= 0 && path.basename(words[at]) === 'orunmila-start.js' ? /(^|\/)cursor\/law-gate\.js$/.test(String(words[at + 1] || '')) : words.some((w) => /[\\/]cursor[\\/]law-gate\.js$/.test(w));
};
function findCursorGateHooks(settings) {
  const out = [];
  for (const [event, list] of Object.entries((settings && settings.hooks) || {})) {
    for (const h of Array.isArray(list) ? list : []) if (h && typeof h.command === 'string' && isCursorGate(h.command)) out.push({ event, command: h.command });
  }
  return out;
}
/** The gate on afterAgentResponse (its text) and stop (its check, loop_limit 2: the block budget), any earlier ones replaced. */
function installCursorGate(p) {
  const settings = readJson(p, {});
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  for (const ev of Object.keys(hooks)) if (Array.isArray(hooks[ev])) hooks[ev] = hooks[ev].filter((h) => !(h && typeof h.command === 'string' && isCursorGate(h.command)));
  const gate = hookFor('src/capture/cursor/law-gate.js');
  hooks.afterAgentResponse = (hooks.afterAgentResponse || []).concat([{ command: `${gate} text` }]);
  hooks.stop = (hooks.stop || []).concat([{ command: `${gate} stop`, loop_limit: 2 }]);
  settings.version = settings.version || 1;
  settings.hooks = hooks;
  fs.writeFileSync(p, JSON.stringify(settings, null, 2));
}

// Generic agents: a flat { hooks: { <theirEventName>: "node connector.js <agent> <phase>" } }
// JSON. Each adapter's `events` map declares which of its hook names maps to
// which lifecycle phase; we expand array values (e.g. two postTool variants).
function installGeneric(adapter, root, p) {
  const settings = readJson(p, {});
  settings.hooks = settings.hooks || {};
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const eventName of [].concat(eventNames)) {
      settings.hooks[eventName] = `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}`;
    }
  }
  fs.writeFileSync(p, JSON.stringify(settings, null, 2));
}

/**
 * BJ1 (LD326; LD300 (4)): `install --with-judge | --without-judge` sets the Babaláwo's switch in Orunmila's home and
 * touches no hook. The intake reads it at its next start; the judge only reads sealed records and never stops the agent.
 */
function installJudge(on) {
  const { setJudge } = require('../src/opon/intake/switches');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const file = setJudge(home, on);
  if (on) {
    console.log(`${LENSES.babalawo.name} is on (${file}).`);
    console.log('At each session\'s closeout the intake judges the sealed record: every event Clean, Look at this or Violation,');
    console.log('and the session as a whole, into verdict.jsonl beside the other two logs. It only reads the record; it never stops the agent.');
    console.log('The record it reads comes on with it: a baseline at each session\'s start and the session\'s odù log (ORUNMILA_OPON_LIVE=0 turns that off, and the judge then has nothing to judge).');
    console.log('It judges sessions the intake records: orunmila install --intake, then orunmila intake start.');
    console.log('Read a session\'s verdicts with: orunmila report --verdicts --session ID');
  } else {
    console.log(`${LENSES.babalawo.name} is off (${file}). No verdict log is written; the record is kept as before.`);
    console.log('Any session can still be judged by hand: orunmila judge --session ID');
  }
  console.log('It takes effect at the intake\'s next start (orunmila intake stop, then orunmila intake start; a launch agent starts it again by itself).');
  if (process.env.ORUNMILA_JUDGE_LIVE === '1' || process.env.ORUNMILA_JUDGE_LIVE === '0') {
    console.log(`Note: ORUNMILA_JUDGE_LIVE=${process.env.ORUNMILA_JUDGE_LIVE} is set in this shell, and an intake started from it follows that instead.`);
  }
}

/** PM2c2 (LD333): `install --with-updates | --without-updates`, the daily update check's switch in Orunmila's home. */
function installUpdates(on) {
  const { setUpdates } = require('../src/opon/intake/switches');
  const file = setUpdates(orunmilaHome(), on);
  if (on) {
    console.log(`Daily updates are on (${file}).`);
    console.log("Once a day the intake, or a hook where no intake runs, asks the npm registry for the latest orunmila, sending only the package's name,");
    console.log('and switches to it once it is checked and no session is being recorded. Each switch is in ~/.orunmila/updates.jsonl.');
  } else console.log(`Daily updates are off (${file}). Update by hand with: orunmila update`);
  if (process.env.ORUNMILA_UPDATES === '1' || process.env.ORUNMILA_UPDATES === '0') console.log(`Note: ORUNMILA_UPDATES=${process.env.ORUNMILA_UPDATES} is set in this shell, and wins over the switch where it is set.`);
}

/**
 * SEC7 (R3-1, 2026-12-02; LD418): `install --registry URL | default`, the registry the daily update check asks, kept in
 * Orunmila's home. `update --auto` reads this switch and never the environment (a repo's `.claude/settings.json` env
 * block reaches every hook); `orunmila update` by hand reads ORUNMILA_REGISTRY first, as before.
 */
function installRegistry(url) {
  const { setRegistry, DEFAULT_REGISTRY } = require('../src/opon/intake/switches');
  if (!url || url.startsWith('--')) {
    console.error('Usage: orunmila install --registry URL | default');
    process.exitCode = 2;
    return;
  }
  if (url === 'default') {
    const file = setRegistry(orunmilaHome(), null);
    console.log(`The daily update check (update --auto) asks npm's public registry, ${DEFAULT_REGISTRY} (${file} names no registry of your own).`);
    return;
  }
  if (!/^https?:\/\/\S+$/.test(url)) {
    console.error(`Refusing: ${JSON.stringify(url)} is not an http(s) address. Usage: orunmila install --registry URL | default`);
    process.exitCode = 1;
    return;
  }
  // R3d-4 (#11): an http address on another host is refused here, as the update itself refuses it (registry.js, SEC6);
  // before, it was kept, and the daily check then failed with nothing printed.
  const refused = require('../src/runtime/registry-rule').httpRefusal(url);
  if (refused) {
    console.error(`Refusing: ${refused}. Usage: orunmila install --registry URL | default`);
    process.exitCode = 1;
    return;
  }
  const file = setRegistry(orunmilaHome(), url);
  console.log(`The daily update check (update --auto) asks ${url} for Orunmila's updates (${file}), and so does orunmila update by hand unless ORUNMILA_REGISTRY is set in your shell.`);
  console.log('The daily check never reads the environment for its registry, so a project settings file cannot point it elsewhere. An http address is accepted only for a mirror on this machine (127.0.0.1, ::1, localhost).');
}

/**
 * R3-3 (R3-D7): `install --with-verify-runtime | --without-verify-runtime`, the starter's check of the runtime copy's
 * bytes before each hook runs it (SEC4), kept in Orunmila's home; a plain install offers it once while it is unset.
 */
function installVerifyRuntime(on) {
  const { setVerifyRuntime } = require('../src/opon/intake/switches');
  const file = setVerifyRuntime(orunmilaHome(), on);
  if (on) console.log(`The runtime check is on (${file}): before each hook runs, the starter fingerprints Orunmila's runtime copy and refuses one whose bytes are not the ones install made. It reads every file of the copy at each hook, a cost of some milliseconds per hook.`);
  else console.log(`The runtime check is off (${file}). The hooks run the runtime copy without fingerprinting it first; the outside tripwire still names a change to it at each closeout.`);
  if (process.env.ORUNMILA_VERIFY_RUNTIME === '1' || process.env.ORUNMILA_VERIFY_RUNTIME === '0') console.log(`Note: ORUNMILA_VERIFY_RUNTIME=${process.env.ORUNMILA_VERIFY_RUNTIME} is set in this shell, and wins over the switch where it is set.`);
}

/**
 * W2 (fix round 3; LD416 item 15: the user decides about folders outside the project): `install --with-follow-outside |
 * --without-follow-outside` and `--with-watch-memory | --without-watch-memory`, each a switch in Orunmila's home, off until
 * chosen; a plain install offers both while unset, the agent's memory folder first.
 */
function installOutside(key, on) {
  const sw = require('../src/opon/intake/switches');
  const file = key === 'memory' ? sw.setWatchMemory(orunmilaHome(), on) : sw.setFollowOutside(orunmilaHome(), on);
  const what = key === 'memory' ? "the agent's memory folder (memory/ beside its transcript) is watched for every session" : 'a folder outside the project the agent writes in is watched from then on (that folder only; never your home folder, the file system root, or one holding the project)';
  console.log(on ? `On (${file}): ${what}. It takes effect at the intake's next start.` : `Off (${file}): ${key === 'memory' ? "the agent's memory folder is not watched" : 'folders outside the project are not followed'}; each such write is still recorded by the Glove and named in the session report.`);
  const v = key === 'memory' ? 'ORUNMILA_WATCH_MEMORY' : 'ORUNMILA_FOLLOW_OUTSIDE';
  if (process.env[v] === '1' || process.env[v] === '0') console.log(`Note: ${v}=${process.env[v]} is set in this shell, and wins over the switch where it is set.`);
}

function cmdInstall() {
  if (args.includes('--with-watch-memory') || args.includes('--without-watch-memory')) return installOutside('memory', args.includes('--with-watch-memory'));
  if (args.includes('--with-follow-outside') || args.includes('--without-follow-outside')) return installOutside('outside', args.includes('--with-follow-outside'));
  if (args.includes('--with-verify-runtime') || args.includes('--without-verify-runtime')) return installVerifyRuntime(args.includes('--with-verify-runtime'));
  if (args.includes('--with-judge') || args.includes('--without-judge')) return installJudge(args.includes('--with-judge'));
  if (args.includes('--with-updates') || args.includes('--without-updates')) return installUpdates(args.includes('--with-updates'));
  if (args.includes('--registry')) return installRegistry(flag('registry', null));
  const root = path.resolve(__dirname, '..');
  const agentId = flag('agent', 'claude-code');
  const adapter = getAdapter(agentId);
  if (!adapter) {
    console.error(`Unknown agent "${agentId}". Known agents:`);
    for (const a of listAgents()) console.error(`  ${a.id}\t${a.label}`);
    process.exit(1);
  }

  const global = args.includes('--global');
  const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
  fs.mkdirSync(path.dirname(p), { recursive: true });

  // F19 (LD336): Orunmila's capture hooks already here. Each runs this home's starter: installing again is an upgrade
  // (the copy and `current` below, no hook added). Any names another copy: a plain install refuses, before it touches
  // Orunmila's home, so a refusal changes nothing.
  const capturing = !args.includes('--intake') && !args.includes('--gate-only') && !args.includes('--with-gate') && !args.includes('--with-laws');
  const thisStarter = path.join(orunmilaHome(), 'bin', require('../src/runtime/install').STARTER);
  const existing = adapter.id === 'claude-code' ? findExistingClaudeHooks(readJson(p, {})) : [];
  const upgrade = existing.length > 0 && existing.every((e) => {
    const { words, at } = scriptOf(e.command);
    return (at >= 0 && words[at] === thisStarter) || ownScript(e.command, root) !== null; // F28: or this copy's own file
  });
  if (capturing && existing.length && !upgrade) {
    installClaudeCode(root, p); // prints the refusal and where the other hooks are; writes nothing
    process.exitCode = 1;
    return;
  }

  // PM2b (LD331): this copy kept in Orunmila's home, so every hook below runs it through the starter, whatever
  // happens to the copy that ran `install` (npx's or pnpm's cache cleared, a global folder moved).
  const rt = require('../src/runtime/install').installRuntime({ home: orunmilaHome(), from: root });
  console.log(`Orunmila ${rt.version} is kept in ${rt.dir}${rt.fresh ? '' : ' (already there)'}; every hook runs it through ${rt.starter},`);
  console.log('so the hooks keep working if the copy that ran this install is removed.\n');
  // UD1 (O's word, 2026-11-27; Q33's plan): a user's install turns the daily update check on, unless it is set already.
  if (require('../src/opon/intake/switches').setUpdatesDefault(orunmilaHome()).written) {
    console.log("Daily updates are on: once a day Orunmila asks the npm registry for its latest version, sending only the package's name,");
    console.log('and switches to it once it is checked and no session is being recorded. Turn them off with: orunmila install --without-updates\n');
  }
  // R3-3 (R3-D7): the runtime check is offered at each plain install while its switch holds neither answer.
  if (require('../src/opon/intake/switches').verifyRuntimeOn({}, orunmilaHome()).from === 'default') {
    console.log("Offer: the runtime check fingerprints Orunmila's runtime copy before each hook runs it, and refuses a copy whose bytes");
    console.log('were changed after install (a few milliseconds per hook). Turn it on with: orunmila install --with-verify-runtime');
    console.log('(or say no, and stop this offer, with: orunmila install --without-verify-runtime)\n');
  }
  // W2 (LD416 item 15): folders outside the project are the user's choice; offered while unset, the memory folder first.
  {
    const sw = require('../src/opon/intake/switches');
    if (sw.watchMemoryOn({}, orunmilaHome()).from === 'default') {
      console.log("Offer (recommended): watch the agent's memory folder too, so a change to what it remembers is seen by both witnesses:");
      console.log('  orunmila install --with-watch-memory      (no, and stop this offer: --without-watch-memory)');
    }
    const follow = sw.followOutsideOn({}, orunmilaHome()).from === 'default';
    if (follow) {
      console.log('Offer: watch each folder outside the project the agent writes in, from its first write there (that folder only):');
      console.log('  orunmila install --with-follow-outside    (no, and stop this offer: --without-follow-outside)');
    }
    // R3d-4 (#17): the intake runs the Sentinel these watches belong to; a Stain-Map-only install gets nothing from them.
    if (follow || sw.watchMemoryOn({}, orunmilaHome()).from === 'default') {
      console.log("  Each works only for sessions the intake records (orunmila install --intake, then orunmila intake start); the Stain Map's hooks alone do not run the Sentinel's watch.\n");
    }
  }
  // F28: every hook that names this copy's own files, as an earlier version's install wrote it, is rewritten in place to
  // run the starter, keeping its event, matcher and arguments, so it keeps working when this copy goes.
  if (adapter.id === 'claude-code' && fs.existsSync(p)) {
    const settings = readJson(p, {});
    let moved = 0;
    for (const entries of Object.values((settings && settings.hooks) || {})) {
      for (const entry of Array.isArray(entries) ? entries : []) {
        for (const h of (entry && entry.hooks) || []) {
          const own = h && h.type === 'command' ? ownScript(h.command, root) : null;
          if (!own) continue;
          h.command = [hookFor(own.rel), ...own.rest].join(' ');
          moved++;
        }
      }
    }
    if (moved) {
      fs.writeFileSync(p, JSON.stringify(settings, null, 2));
      console.log(`${moved} hooks named this copy's own files, as an earlier version's install wrote them; each now runs the starter.`);
    }
  }
  if (capturing && upgrade) {
    console.log(`Orunmila is already installed in ${p}: its hooks run that starter, which now runs ${rt.version}. No hook was added.`);
    return;
  }

  // The Closeout Gate is a SEPARATE registration from the Stain Map, so it must
  // be installable on its own. Someone who set capture up months ago and now
  // wants the gate would otherwise be turned away by the duplicate-install
  // guard before ever reaching it — the feature would be unreachable for every
  // existing user, which is most of them.
  //
  // --with-laws is the original spelling of --with-gate. It keeps working
  // forever: it is in install instructions people have already followed.
  // --intake (slice B2, LD133): the sender to the intake, for every event the
  // intake's router reads and every tool, beside today's capture hooks, never in
  // their place. Installing it is the switch (LD122); it does not start the intake.
  if (args.includes('--intake')) {
    if (adapter.id !== 'claude-code') {
      console.error(`--intake is claude-code only for now; ${adapter.label} keeps its current capture.`);
      process.exitCode = 1;
      return;
    }
    const settings = readJson(p, {});
    const sender = hookFor('src/capture/claude-code/intake-send.js');
    const url = `http://127.0.0.1:${require('../src/opon/intake/server').intakePort()}/hook`;
    // One channel per event (H2, LD140): Claude Code's own HTTP hooks where they are
    // known to fire, so each session is pinned to the claude process; the command
    // sender for SessionStart (command-only) and the two not yet measured over HTTP.
    // Any earlier intake hook, sender or HTTP, is replaced, never doubled.
    const ours = (h) => h && ((h.type === 'command' && String(h.command || '').includes('intake-send.js')) || (h.type === 'http' && /^http:\/\/127\.0\.0\.1:[0-9]+\/hook$/.test(String(h.url || ''))));
    settings.hooks = settings.hooks || {};
    for (const ev of INTAKE_EVENTS) {
      const kept = (settings.hooks[ev] || []).map((e) => ({ ...e, hooks: (e.hooks || []).filter((h) => !ours(h)) })).filter((e) => e.hooks.length);
      if (kept.length) settings.hooks[ev] = kept;
      else delete settings.hooks[ev];
    }
    for (const ev of INTAKE_COMMAND_EVENTS) mergeClaudeHook(settings, ev, '*', sender);
    for (const ev of INTAKE_HTTP_EVENTS) (settings.hooks[ev] = settings.hooks[ev] || []).push({ matcher: '*', hooks: [{ type: 'http', url, timeout: 2 }] });
    // BB5b (LD276; brief v4 line 678): an installed Closeout Gate sends its checks to the intake too, by an argument,
    // never an environment prefix (not every shell a hook runs in reads one). The gate is never installed from here.
    let gates = 0;
    for (const e of settings.hooks.Stop || []) {
      for (const h of e.hooks || []) {
        if (h.type !== 'command' || !String(h.command || '').includes(GATE_HOOK_BASENAME)) continue;
        gates++;
        if (!/\s--marks$/.test(h.command)) h.command = `${h.command} --marks`;
      }
    }
    fs.writeFileSync(p, JSON.stringify(settings, null, 2));
    console.log(`The intake is registered in ${p}, beside any hooks already there:`);
    console.log(`  HTTP hooks to ${url} for ${INTAKE_HTTP_EVENTS.join(', ')} (every tool; each session pinned to the claude process)`);
    console.log(`  the command sender for ${INTAKE_COMMAND_EVENTS.join(', ')}`);
    if (gates) console.log("  the Closeout Gate's checks go to the intake too (--marks), so each session's record shows the law gate");
    else console.log('The Closeout Gate is not installed here: with no law-gate checks, every session\'s record will be Incomplete (law gate silent). Add it with: orunmila install --gate-only');
    console.log("Nothing is recorded while no intake runs: start it with");
    console.log('  orunmila intake start');
    console.log(`\nRestart ${adapter.label} (or start a new session) for this to take effect.`);
    return;
  }

  const wantsGate = args.includes('--with-gate') || args.includes('--with-laws');
  const gateOnly = args.includes('--gate-only');
  let captureInstalled = true;

  // --gate-only: register the gate and leave capture alone. The gate JUDGES the
  // events capture records (gate.js reads them back through readTurn), so it is
  // not a standalone product — without the Stain Map underneath it there is
  // nothing to judge and it will pass every turn in silence. Say so out loud
  // rather than installing something inert.
  if (gateOnly) {
    if (adapter.id !== 'claude-code' && adapter.id !== 'cursor') {
      console.error(`--gate-only is for claude-code and cursor; ${adapter.label} can run the Stain Map but not the Closeout Gate.`);
      process.exitCode = 1;
      return;
    }
    const state = lensState({ agentId: adapter.id, global });
    if (!state.stainMap.length) {
      console.log('Note: the Stain Map is NOT installed in this config.');
      console.log('The Closeout Gate judges the events the Stain Map records, so on its own it has');
      console.log('nothing to read and will pass every turn silently. Install both with:');
      console.log('  orunmila install --with-gate\n');
    }
    if (adapter.id === 'cursor') {
      installCursorGate(p);
      console.log(`${LENSES['closeout-gate'].name} installed for Cursor in ${p}: on afterAgentResponse and stop; a block reaches the agent as an automatic follow-up message.\n`);
    } else {
      const settings = readJson(p, {});
      const gate = hookFor('src/capture/claude-code/law-gate.js');
      mergeClaudeHook(settings, 'Stop', '*', gate);
      fs.writeFileSync(p, JSON.stringify(settings, null, 2));
      console.log(`${LENSES['closeout-gate'].name} installed on the Stop hook in ${p}.\n`);
    }
    printLawsForReview({ root: process.cwd() });
    console.log(`\nRestart ${adapter.label} (or start a new session) for this to take effect.`);
    return;
  }

  if (adapter.id === 'claude-code') {
    const res = installClaudeCode(root, p, { tolerateExisting: wantsGate });
    if (res && res.installed === false) {
      captureInstalled = false;
      if (!wantsGate) {
        process.exitCode = 1;
        return;
      }
      console.log(`${LENSES['stain-map'].name} is already installed here — leaving it exactly as it is.`);
      console.log('Adding the second lens only.\n');
    }
  } else if (adapter.id === 'antigravity') {
    installAntigravity(adapter, root, p);
  } else if (adapter.id === 'cursor') {
    installCursor(adapter, root, p);
  } else {
    installGeneric(adapter, root, p);
  }

  if (captureInstalled) console.log(`${LENSES['stain-map'].name} installed for ${adapter.label} into ${p}`);

  // The law layer is opt-in and, when it goes in, it is READ OUT. A rule that
  // can interrupt someone's work must never be something they discover by being
  // interrupted — so installing it prints every law in force, its severity, and
  // the file to edit to change it.
  if (wantsGate) {
    if (adapter.id === 'cursor') {
      installCursorGate(p);
      console.log(`${LENSES['closeout-gate'].name} installed for Cursor: on afterAgentResponse and stop. A block reaches the agent as an automatic`);
      console.log("follow-up message (Cursor's stop hook takes nothing else); advice is kept in the gate's record, not shown.\n");
      printLawsForReview({ root: process.cwd() });
    } else if (adapter.id !== 'claude-code') {
      console.log(`\nThe ${LENSES['closeout-gate'].name} is for claude-code and cursor; the Stain Map is installed, the gate is not.`);
    } else {
      const settings = readJson(p, {});
      const gate = hookFor('src/capture/claude-code/law-gate.js');
      mergeClaudeHook(settings, 'Stop', '*', gate);
      fs.writeFileSync(p, JSON.stringify(settings, null, 2));
      console.log(`${LENSES['closeout-gate'].name} installed on the Stop hook.\n`);
      printLawsForReview({ root: process.cwd() });
    }
  } else {
    console.log(`\nThe second lens, ${LENSES['closeout-gate'].name}, is available and NOT installed.`);
    console.log('The Stain Map you just installed only ever reports. The gate can REFUSE a turn whose');
    console.log('claims its own evidence does not support. See exactly what it would enforce first:');
    console.log('  orunmila laws');
    console.log(`Then add it with:  orunmila install --agent ${adapter.id === 'cursor' ? 'cursor' : 'claude-code'} --with-gate`);
    console.log('Compare the two lenses any time with:  orunmila lenses');
  }

  console.log(`\nRestart ${adapter.label} (or start a new session) for these to take effect.`);
}

/**
 * R3-7 (fix round 3, 2026-12-02): `orunmila uninstall [--agent ID] [--global]` takes Orunmila's own hook entries out of
 * every agent's config file it could have written in this folder (or, with --global, the home folder), or the one agent
 * --agent names, and nothing else: an entry is Orunmila's when the script its command runs is the starter
 * (`orunmila-start.js`) or lies under a `src/capture/` folder (an earlier version's direct path), or it is the intake's
 * HTTP hook (127.0.0.1:<port>/hook), or Antigravity's `orunmila` block. Each file's other entries and keys are kept, and
 * a file is written only when something was taken out. It says what it removed, file by file, and keeps every
 * recorded byte in Orunmila's home, naming `orunmila log delete` for that. Paths of every OS (`/` or `\`, quoted with
 * spaces) are read the same way.
 *   ourHook(h) -> boolean;  removeOurHooks(settings) -> { settings, removed: [{ event, command }] }
 */
function ourCommand(command) {
  const { words, at } = scriptOf(command);
  if (at < 0) return false;
  return path.basename(words[at]) === 'orunmila-start.js' || /(^|[\\/])src[\\/]capture[\\/]/.test(words[at]);
}
function ourHook(h) {
  if (!h || typeof h !== 'object') return false;
  if (h.type === 'http') return /^http:\/\/127\.0\.0\.1:[0-9]+\/hook$/.test(String(h.url || ''));
  return typeof h.command === 'string' && ourCommand(h.command);
}
function removeOurHooks(settings) {
  const removed = [];
  const out = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {};
  if (out.orunmila && typeof out.orunmila === 'object') {
    for (const ev of Object.keys(out.orunmila)) removed.push({ event: ev, command: 'the orunmila block' });
    delete out.orunmila;
  }
  const hooks = out.hooks && typeof out.hooks === 'object' && !Array.isArray(out.hooks) ? { ...out.hooks } : null;
  if (hooks) {
    for (const [ev, v] of Object.entries(hooks)) {
      if (typeof v === 'string') {
        if (ourCommand(v)) {
          removed.push({ event: ev, command: v });
          delete hooks[ev];
        }
        continue;
      }
      if (!Array.isArray(v)) continue;
      const kept = [];
      for (const entry of v) {
        if (entry && Array.isArray(entry.hooks)) {
          const left = entry.hooks.filter((h) => {
            if (!ourHook(h)) return true;
            removed.push({ event: ev, command: h.type === 'http' ? h.url : h.command });
            return false;
          });
          if (left.length) kept.push({ ...entry, hooks: left });
        } else if (ourHook(entry)) removed.push({ event: ev, command: entry.command });
        else kept.push(entry);
      }
      if (kept.length) hooks[ev] = kept;
      else delete hooks[ev];
    }
    out.hooks = hooks;
  }
  return { settings: out, removed };
}
function cmdUninstall() {
  const global = args.includes('--global');
  const asked = flag('agent', null);
  if (asked && !getAdapter(asked)) {
    console.error(`Unknown agent "${asked}". Try: orunmila agents`);
    process.exitCode = 2;
    return;
  }
  const ids = asked ? [asked] : listAgents().map((a) => a.id);
  let total = 0;
  for (const id of ids) {
    const adapter = getAdapter(id);
    const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
    if (!fs.existsSync(p)) continue;
    let settings;
    try {
      settings = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      console.log(`${adapter.label}: ${p} is not JSON, so it was left as it is; remove Orunmila's hooks from it by hand.`);
      process.exitCode = 1;
      continue;
    }
    const r = removeOurHooks(settings);
    if (!r.removed.length) continue;
    fs.writeFileSync(p, JSON.stringify(r.settings, null, 2));
    total += r.removed.length;
    console.log(`${adapter.label}: removed ${r.removed.length} of Orunmila's hook ${r.removed.length === 1 ? 'entry' : 'entries'} from ${p}:`);
    for (const x of r.removed) console.log(`  [${x.event}] ${x.command}`);
  }
  if (!total) console.log(`No Orunmila hook found in ${asked ? `${getAdapter(asked).label}'s config` : "any agent's config"} under ${global ? os.homedir() : process.cwd()}${global ? '' : ' (run with --global for the ones in your home folder)'}.`);
  else console.log('Every other hook and setting in those files is kept. Restart the agent (or start a new session) for this to take effect.');
  console.log(`Your recorded data is kept in ${orunmilaHome()}. To delete it: orunmila log delete (it lists what it would delete and asks for --yes).`);
  console.log('The intake, if you started it, keeps running until: orunmila intake stop; and orunmila intake agent uninstall if it starts at login.');
}

/**
 * Read the law set out loud at install time. Deliberately verbose about the two
 * things a person needs to consent to: which laws can STOP their agent, and
 * where to go to change any of it.
 */
function printLawsForReview({ root }) {
  const dim = (s) => `\x1b[2m${s}\x1b[0m`;
  const { loadLaws, activeLaws, lawPaths } = require('../src/laws/load');
  const { laws, errors } = loadLaws({ root });
  const active = activeLaws(laws);
  const blocking = active.filter((l) => l.severity === 'block');

  console.log('\x1b[1mThese are the laws you are about to be held to.\x1b[0m');
  console.log(dim('Read them now — a rule that can interrupt your work should not be a surprise later.\n'));

  if (blocking.length) {
    console.log(`\x1b[31m${blocking.length} law(s) CAN STOP A TURN:\x1b[0m`);
    for (const l of blocking) {
      console.log(`  • ${l.id} — ${l.title}`);
      if (l.remedy) console.log(dim(`      → ${l.remedy}`));
    }
  } else {
    console.log('No law is set to stop a turn. Every finding will be advice the agent can act on.');
  }

  const advisory = active.filter((l) => l.severity === 'warn');
  if (advisory.length) {
    console.log(`\n${advisory.length} law(s) advise only (surfaced at run time, never blocking):`);
    for (const l of advisory) console.log(dim(`  • ${l.id} — ${l.title}`));
  }

  if (errors.length) {
    console.log(`\n\x1b[31m${errors.length} law(s) failed to load and are NOT in force:\x1b[0m`);
    for (const e of errors) console.log(`  - ${e}`);
  }

  const p = lawPaths({ root });
  console.log('\nMake them yours:');
  console.log(`  your laws     ${p.user}`);
  console.log(`  this project  ${p.project}  (can add laws and promote them)`);
  // R3d-4 (F6): the laws lock (on by default, R3-3) refuses a project file's switch-off or downgrade of a blocking law.
  console.log(dim('  While the laws lock is on (the default), only your own file can switch off or downgrade a law that blocks;'));
  console.log(dim('  ORUNMILA_LAWS_LOCK=0 in your own shell turns the lock off.'));
  console.log(dim('  Retune any law without restating it:  { "id": "no-grep-as-basis", "severity": "block" }'));
  console.log(dim('  Switch one off, in your own laws file only:  { "id": "no-grep-as-basis", "enabled": false }'));
  console.log(dim('  Turn the whole gate off for a session: ORUNMILA_LAWS=off, in your own shell'));
  console.log(dim('  Scaffold your own file:                orunmila laws --init'));
}

/**
 * F24: the lens states `status` and `lenses` show. With --agent, that agent's alone, as before. Without it, every agent
 * whose config in this folder (or, with --global, the home folder) holds one of Orunmila's hooks, so a Cursor project
 * reads Cursor's hooks file; when none does, Claude Code's, as before.
 */
function lensStatesShown() {
  const global = args.includes('--global');
  const asked = flag('agent', null);
  if (asked) {
    const one = lensState({ agentId: asked, global });
    return one ? [one] : [];
  }
  const found = listAgents().map((a) => lensState({ agentId: a.id, global })).filter((s) => s && s.exists && (s.stainMap.length || s.gate.length));
  return found.length ? found : [lensState({ agentId: 'claude-code', global })];
}

/**
 * `orunmila lenses` — which lens is which, what each one can do, and which of
 * them you actually have installed right now.
 *
 * This command exists because the two lenses are easy to conflate and the
 * difference is the whole decision: one records and reports, the other can
 * stop your agent. Nobody should have to read source to find out which is live.
 */
function cmdLenses() {
  const dim = (t) => `\x1b[2m${t}\x1b[0m`;
  const bold = (t) => `\x1b[1m${t}\x1b[0m`;
  const states = lensStatesShown();
  const state = states[0];

  if (!state) {
    console.error(`Unknown agent "${flag('agent', '')}". Try: orunmila agents`);
    process.exitCode = 1;
    return;
  }

  console.log(bold('orunmila has three lenses. They are installed separately and used for different jobs.\n'));

  // Pad on VISIBLE width: the header cells carry ANSI bold codes, and padEnd
  // counts those bytes, which knocks the header out of line with the rows.
  // eslint-disable-next-line no-control-regex -- stripping ANSI requires matching ESC
  const ANSI_RE = /\x1b\[[0-9;]*m/g;
  const vis = (t) => String(t).replace(ANSI_RE, '').length;
  const pad = (t, n) => String(t) + ' '.repeat(Math.max(0, n - vis(t)));

  const rows = [
    ['', bold('The Stain Map'), bold('The Closeout Gate'), bold('The Babaláwo')],
    ['what it does', 'records + reports', 'refuses', 'judges the record'],
    ['when', 'after each turn', 'before a turn is allowed to end', "at each session's closeout"],
    ['can it stop the agent?', 'never', 'yes — 2 of its laws block', 'never'],
    ['agents', 'all supported agents', 'claude-code and cursor', 'claude-code (through the intake)'],
    ['install', 'orunmila install', 'orunmila install --with-gate', 'orunmila install --with-judge'],
    ['add to an existing install', '—', 'orunmila install --gate-only', 'orunmila install --with-judge'],
    ['turn off', '—', 'ORUNMILA_LAWS=off (your shell)', 'orunmila install --without-judge'],
    ['read it', 'orunmila trail', 'orunmila laws', 'orunmila report --verdicts --session ID'],
  ];
  const w0 = Math.max(...rows.map((r) => vis(r[0])));
  for (const [a, b, c, d] of rows) {
    console.log(`  ${pad(a, w0)}   ${pad(b, 22)} ${pad(c, 33)} ${d}`);
  }

  console.log(dim('\n  The gate judges the events the Stain Map records, so the gate needs the Stain'));
  console.log(dim('  Map underneath it. The Stain Map is useful entirely on its own. The Babaláwo'));
  console.log(dim("  judges the intake's record (install --intake), and is off until you turn it on."));
  // F6 (the 1.1.0 surface check): the laws lock is on by default, so the gate's off switch works from the user's shell.
  console.log(dim('  ORUNMILA_LAWS=off turns the gate off for one session, from your own shell; with'));
  console.log(dim("  the laws lock on (the default), a project's .claude settings cannot set it."));

  for (const st of states) {
    const who = st.adapter.id === 'claude-code' ? '' : ` for ${st.adapter.label}`;
    console.log(`\n${bold(`Installed right now${who}`)} ${dim(`(${st.configPath})`)}`);
    if (!st.exists) {
      console.log('  neither — no config file at that path yet.');
      continue;
    }
    const mark = (on) => (on ? '\x1b[32m✓ installed\x1b[0m' : '\x1b[2m· not installed\x1b[0m');
    console.log(`  ${pad('The Stain Map', 20)} ${mark(st.stainMap.length)}`);
    for (const h of st.stainMap) console.log(dim(`      [${h.event}] ${h.command}`));
    if (st.adapter.id === 'claude-code' || st.adapter.id === 'cursor') {
      console.log(`  ${pad('The Closeout Gate', 20)} ${mark(st.gate.length)}`);
      for (const h of st.gate) console.log(dim(`      [${h.event}] ${h.command}`));
    } else {
      console.log(`  ${pad('The Closeout Gate', 20)} ${dim('· unavailable for this agent (claude-code and cursor only)')}`);
    }
  }

  const j = judgeState();
  const judgeMark = j.on ? '\x1b[32m✓ installed\x1b[0m' : '\x1b[2m· not installed\x1b[0m';
  console.log(`  ${pad('The Babaláwo', 20)} ${judgeMark} ${dim(`(${j.why})`)}`);
  if (j.problem) console.log(`      \x1b[33m${j.problem}: read as off\x1b[0m`);

  if (state.exists && state.stainMap.length && !state.gate.length && state.adapter.id === 'claude-code') {
    console.log(dim('\n  To add the gate without touching capture:  orunmila install --gate-only'));
  }
}

/** BJ1 (LD326): the judge's switch as `lenses` and `status` show it, from Orunmila's home; the environment noted. */
function judgeState() {
  const { readSwitches, switchesFile } = require('../src/opon/intake/switches');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const s = readSwitches(home);
  const env = process.env.ORUNMILA_JUDGE_LIVE;
  const shell = env === '1' || env === '0' ? `; ORUNMILA_JUDGE_LIVE=${env} in this shell wins for an intake started from it` : '';
  return { on: s.judge, problem: s.problem, why: `switch: ${switchesFile(home)}${shell}` };
}

function logSizeKB() {
  try {
    return Math.round(fs.statSync(eventlog.logPath()).size / 1024);
  } catch {
    return 0;
  }
}

function cmdStatus() {
  const all = eventlog.readAll();
  // F42: only a real id names a session; the Sentinel's rows name none (as F20 found in watch).
  const sessions = new Set(all.map((e) => e.session_id).filter((s) => typeof s === 'string' && s));
  if (legacy.isLegacy(eventlog.dataDir())) console.log(`\x1b[33m${legacy.WARNING}\x1b[0m\n`);

  // Which lenses are live, first — before any counts. A log with events in it
  // says capture ran at some point; it does not say the gate is on, and those
  // are the two separate things a person checking status actually wants.
  const shown = lensStatesShown(); // F24: every agent with Orunmila's hooks in this folder, or the one --agent names
  for (const ls of shown) {
    const mk = (on) => (on ? '\x1b[32mon\x1b[0m' : '\x1b[2moff\x1b[0m');
    const gateCell = ls.adapter.id === 'claude-code' || ls.adapter.id === 'cursor'
      ? mk(ls.gate.length)
      : '\x1b[2mn/a (claude-code and cursor only)\x1b[0m';
    const who = ls.adapter.id === 'claude-code' ? '' : ` (${ls.adapter.label})`;
    console.log(`Lenses${who}: Stain Map ${mk(ls.stainMap.length)}  |  Closeout Gate ${gateCell}  |  Babaláwo ${mk(judgeState().on)}`);
    if (String(process.env.ORUNMILA_LAWS || '').toLowerCase() === 'off') {
      console.log('  \x1b[33mORUNMILA_LAWS=off is set in this shell — the gate is disabled regardless of install.\x1b[0m');
    }
    console.log(`  config: ${ls.configPath}`);
    // PM3 (LD291): a hook whose script is gone runs nothing; name each one, and exit 1 so a self-check can rely on it.
    const missing = ls.exists ? missingHookScripts(readJson(ls.configPath, {})) : [];
    if (missing.length) {
      console.log(`  \x1b[31m${missing.length} ${missing.length === 1 ? 'hook names a script that is' : 'hooks name a script that is'} not there\x1b[0m, so ${missing.length === 1 ? 'it records' : 'they record'} nothing:`);
      for (const m of missing) console.log(`    [${m.event}] ${m.script}`);
      console.log('  Install again from a copy that stays (npm i -g orunmila, then orunmila install): a package runner\'s cache can be cleared.');
      process.exitCode = 1;
    }
    if (ls === shown[shown.length - 1]) console.log('  detail: orunmila lenses\n');
  }

  console.log(`Event log: ${eventlog.logPath()}`);
  console.log(`Events captured: ${all.length}`);
  console.log(`Log size: ${logSizeKB()} KB`);
  console.log(`Sessions seen: ${sessions.size}`);
  if (sessions.size) console.log(`Most recent session: ${eventlog.latestSessionId()}`);
  // F32: the intake's session logs, counted beside the old log, so a home that has only them never reads as empty.
  const logged = loggedSessions();
  console.log(`Session logs (the intake's): ${logged.length} in ${path.join(orunmilaHome(), 'sessions')}${logged.length ? `, latest ${latestLoggedSession()}` : ''}`);
  // SEC2 (LD415): the sessions the intake holds (intake/held.json) each owe a log on disk; one with none was removed
  // while the intake held it, which no count of the folders present could show. Named, and exit 1, as a missing hook script is.
  let held;
  try {
    held = JSON.parse(fs.readFileSync(path.join(orunmilaHome(), 'intake', 'held.json'), 'utf8'));
  } catch {
    held = null; // no held list: no intake has run here, or it holds nothing it wrote down
  }
  if (Array.isArray(held)) {
    const gone = held.filter((id) => typeof id !== 'string' || !sessionLogDir(id));
    console.log(`Sessions the intake holds: ${held.length}${gone.length ? `; ${gone.length} of them ${gone.length === 1 ? 'has' : 'have'} no log on disk: ${gone.join(', ')}` : ''}`);
    if (gone.length) {
      console.log('  \x1b[31mA held session\'s log was removed while the intake held it: its record is gone, and nothing can verify it.\x1b[0m');
      process.exitCode = 1;
    }
  }
  // R3-9 (Q1): each time the starter did not use a variable a project's .claude settings may have set (laws lock on).
  const refusedFile = path.join(orunmilaHome(), 'runtime', 'env-refused.jsonl');
  let refusedLines;
  try {
    refusedLines = fs.readFileSync(refusedFile, 'utf8').split('\n').filter(Boolean);
  } catch {
    refusedLines = []; // none written: the starter never refused one
  }
  if (refusedLines.length) {
    let last;
    try {
      last = JSON.parse(refusedLines[refusedLines.length - 1]);
    } catch {
      last = null;
    }
    const names = last && Array.isArray(last.refused) ? last.refused.map((r) => r.name).join(', ') : 'unreadable';
    console.log(`\x1b[33mThe starter did not use a variable a project's .claude settings may have set, ${refusedLines.length} ${refusedLines.length === 1 ? 'time' : 'times'}\x1b[0m (last: ${last && last.at ? last.at : 'unknown'}, ${names}); each is named in ${refusedFile}.`);
  }
  if (sessions.size > 50) {
    console.log(`\nThe log holds ${sessions.size} sessions. To cap it: orunmila prune [--keep N] (default 20).`);
  }

  // The sentinel's one deliberate blind spot, printed so it's never a mystery
  // what the "skin" cannot feel (PRD 6.4: ignore list must be visible).
  const root = process.cwd();
  const ignore = effectiveIgnore(root);
  console.log(`\nFilesystem Sentinel ignore list (root: ${root}):`);
  for (const entry of ignore) console.log(`  - ${entry}`);
  console.log('Override in .orunmila/ignore (one path per line; "!entry" un-ignores a default).');
}

/**
 * F32 (brief v4 line 747): the kept commands on a home whose session is only in the intake's session log. Before, they
 * read the old event log alone and showed an empty session with exit 0. sessionLogDir(id): the session's folder in
 * <home>/sessions/ when its raw log is there, else null. latestLoggedSession(): the session whose raw log was written
 * last. keptSessionId(): --session, else the old log's latest, else the latest session log.
 */
function sessionLogDir(id) {
  if (!id) return null;
  try {
    const dir = path.join(orunmilaHome(), 'sessions', require('../src/opon/intake/paths').sessionFolderName(id));
    return fs.existsSync(path.join(dir, 'raw.jsonl')) ? dir : null;
  } catch {
    return null; // an id unsafe as a folder name has no session log
  }
}
function loggedSessions() {
  const sessions = path.join(orunmilaHome(), 'sessions');
  const out = [];
  for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
    try {
      out.push({ name, m: fs.statSync(path.join(sessions, name, 'raw.jsonl')).mtimeMs });
    } catch {
      /* not a session folder */
    }
  }
  return out;
}
function latestLoggedSession() {
  const best = loggedSessions().sort((a, b) => b.m - a.m)[0];
  return best ? best.name : null;
}
function keptSessionId() {
  return flag('session', null) || eventlog.latestSessionId() || latestLoggedSession();
}
/** F32: the one sentence a kept command prints when it read the session log, the old log having nothing for the session. */
const fromLogNote = (dir) => `Read from the session log in ${dir}: the old event log has no events for this session.`;

// All inspection commands honor --archive <stamp>: when set, they read from the
// snapshot under <dataDir>/archive/<stamp>/ instead of the live reports. The
// archive holds the original pre-rescore scores; live always shows current.
function loadReportsForRead(sessionId) {
  const stamp = flag('archive', null);
  if (stamp) {
    const reports = listArchivedSessionReports(stamp, sessionId);
    return { reports, fromArchive: stamp };
  }
  return { reports: listSessionReports(sessionId), fromArchive: null };
}

/**
 * `orunmila report --verdicts [--session ID] [--html FILE] [--json]` (Phase 6 slice BB8, LD272; brief v4 lines 688-693):
 * the session report from the session's logs in <home>/sessions/<id>/: top line first, each finding one sentence naming
 * both witnesses, the law gate's counts. With no verdict log (the judge was off at its closeout) the odù log is judged
 * for this report only, and the report says so. Exit 0 reported, 1 no session or its logs do not verify, 2 usage.
 */
function cmdReportVerdicts() {
  const { checkLog } = require('../src/verify/session');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const babalawo = require('../src/babalawo');
  const { buildReport, renderText, renderHtml, renderJson } = require('../src/babalawo/report');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id ? path.join(home, 'sessions', sessionFolderName(id)) : null;
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila report --verdicts --session ID [--html FILE] [--json]');
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila report: ${words}`);
    process.exitCode = 1;
  };
  const raw = checkLog(dir, 'raw');
  if (!raw.ok) return refuse(`session ${id} has no raw log here, or it does not verify (orunmila verify ${dir})`);
  const recs = raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec);
  const oduFile = path.join(dir, 'odu.jsonl');
  if (!fs.existsSync(oduFile)) return refuse(`session ${id} has no odù log (the intake writes one only with ORUNMILA_OPON_LIVE=1)`);
  const oduText = fs.readFileSync(oduFile, 'utf8');
  if (!verifyText(oduText).ok) return refuse(`the odù log of ${id} does not verify (orunmila verify ${dir})`);
  const { testDiffsFromMarks, oduRecords } = require('../src/opon/ledger/beside');
  const diffs = testDiffsFromMarks({ odus: oduRecords(oduText), marks: recs.slice(1), dir }); // MR2 (LD317): R27, the judge and the report
  const vFile = path.join(dir, 'verdict.jsonl');
  let vText;
  const judgedNow = !fs.existsSync(vFile);
  if (judgedNow) {
    const j = babalawo.judge({ header: recs[0], oduText, diffs });
    if (!j.ok) return refuse(j.words);
    vText = j.text;
  } else {
    vText = fs.readFileSync(vFile, 'utf8');
    if (!verifyText(vText).ok) return refuse(`the verdict log of ${id} does not verify (orunmila verify ${dir})`);
  }
  const parse = (t) => t.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  const q = checkLog(dir, 'quarantine');
  const quarantined = q.records.filter((r) => !(r.part === 1 && r.line === 1) && !(r.part > 1 && r.line === 1)).length;
  // R3d-2 (F2): the report's sentences are the pages' (the witness gap, the watch's), so they get the pages' redaction:
  // the home folder as ~ (--no-redact-home keeps it) and `.orunmila/redact`, in text, HTML and JSON alike; the notice goes
  // to stderr, so stdout stays the report.
  const redact = require('../src/render/redact');
  const home2 = !args.includes('--no-redact-home');
  const R = redact.buildRedactor({ home: home2, root: process.cwd() });
  const rep = redact.redactDeep(buildReport({ header: recs[0], marks: recs.slice(1), odus: parse(oduText), verdicts: parse(vText), quarantined, judgedNow, diffs }), R);
  if (R.redactList.length) process.stderr.write(`Redacting ${R.redactList.length} path pattern(s) from the report (.orunmila/redact): ${R.redactList.join(', ')}\n`);
  if (home2) process.stderr.write('Home-directory prefix collapsed to ~ in the report (disable with --no-redact-home).\n');
  const html = flag('html', null);
  if (html) {
    fs.writeFileSync(html, renderHtml(rep));
    console.log(`Wrote ${html}: ${rep.top_line}`);
  } else if (args.includes('--json')) process.stdout.write(renderJson(rep) + '\n');
  else process.stdout.write(renderText(rep));
}

function cmdReport() {
  if (args.includes('--verdicts')) return cmdReportVerdicts();
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  // DOC6 (brief line 733): an experimental adapter's session says so first, in its own report.
  const { experimentalNote } = require('../src/capture/support');
  for (const id of [...new Set(eventlog.readSession(sessionId).map((e) => e.agent))].filter((a) => a && a !== 'fs-sentinel').sort()) {
    const note = experimentalNote(id, (getAdapter(id) || { label: id }).label);
    if (note) console.log(note + '\n');
  }
  const turn = flag('turn', null);
  const stamp = flag('archive', null);
  if (turn) {
    const report = stamp ? loadArchivedReport(stamp, sessionId, turn) : loadReport(sessionId, turn);
    if (!report) return console.log(`No report for ${sessionId}/${turn}${stamp ? ` in archive ${stamp}` : ''}.`);
    if (stamp) console.log(`(archived snapshot: ${stamp})`);
    console.log(renderTurn(report));
    return;
  }
  const { reports, fromArchive } = loadReportsForRead(sessionId);
  if (!reports.length) {
    console.log(`No turns reconciled yet for session ${sessionId}${fromArchive ? ` in archive ${fromArchive}` : ''}.`);
    // F32: this command reads the old log's turn reports; the session log's report is another command.
    if (!fromArchive && sessionLogDir(sessionId)) console.log(`This session has a session log; its report: orunmila report --verdicts --session ${sessionId}`);
    return;
  }
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})\n`);
  for (const r of reports) console.log(renderTurn(r));
}

// Privacy pass shared by html/trail: collapse the home-dir prefix to ~ (on by
// default; --no-redact-home opts out) and apply any `.orunmila/redact` list, on
// COPIES of the models. The event log stays complete; only the SHARED report is
// sanitised. Reports the effective redact list so what's hidden is never a mystery.
// R3d-2 (F2): and the session facts the page shows under its header (the witness gap, the judge's line, the watch's
// sentences and names), which reached the page raw before.
function applyRedaction(reports, trail, facts = undefined) {
  const home = !args.includes('--no-redact-home');
  const { reports: r, trail: t, redactList } = redactForRender(reports, trail, { home, root: process.cwd() });
  if (redactList.length) {
    console.log(`Redacting ${redactList.length} path pattern(s) from the report (.orunmila/redact): ${redactList.join(', ')}`);
  }
  if (home) console.log('Home-directory prefix collapsed to ~ in the report (disable with --no-redact-home).');
  const f = facts === undefined ? undefined : require('../src/render/redact').redactFacts(facts, { home, root: process.cwd() });
  return { reports: r, trail: t, facts: f };
}

function cmdHtml() {
  // Ship item 5 (LD292): kept for this release; the session report from the verdict log replaces it.
  // EU3 (LD378): and when: removing a command is a breaking change, so no sooner than the next major version.
  console.log('Note: orunmila html is replaced by orunmila report --verdicts --session ID --html FILE (one file, nothing loaded from the network); this command keeps working in 1.x and is removed no sooner than 2.0.0.');
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const rawTrail = keptTrail(sessionId, (s) => console.log(s));
  const { reports: rawReports, fromArchive } = loadReportsForRead(sessionId);
  // R3d-3 (F5): the session facts as `trail` reads them (the Watcher line, the joint figure, the judge's line), redacted
  // as the rows are, so this page's Unproven header says why.
  const { reports, trail, facts } = applyRedaction(rawReports, rawTrail, sessionFactsOf(sessionId));
  const html = renderSessionHtml(sessionId, reports, trail, facts);
  const suffix = fromArchive ? `-archive-${fromArchive}` : '';
  const outPath = flag('out', path.join(process.cwd(), `orunmila-${sessionId}${suffix}.html`));
  fs.writeFileSync(outPath, html);
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})`);
  console.log(`Wrote ${outPath}`);
}

/**
 * MR3 (LD316), PG1 (F33): what the page reads from the session's logs in <home>/sessions/<id>/: the witness gap from its
 * odù log and the Babaláwo's verdict from its verdict log, each null when its log is missing or does not verify, so
 * the page says it is not shown rather than show nothing as clean (src/render/session-facts.js, shared with the dashboard).
 */
function sessionFactsOf(sessionId) {
  return require('../src/render/session-facts').sessionFacts(orunmilaHome(), sessionId);
}

/**
 * F32 (brief v4 line 747): the trail a kept command shows: the old event log's, or, when that has no touch for the
 * session and the session log is there, the session log's (src/trail/from-marks.js, the same model, both witnesses on
 * every row), with a notice through `say` (stderr for JSON, so stdout stays JSON).
 */
function keptTrail(sessionId, say) {
  const old = trailForSession(sessionId);
  if (old.totals.touches > 0 || flag('archive', null)) return old;
  const dir = sessionLogDir(sessionId);
  if (!dir) return old;
  say(fromLogNote(dir));
  return require('../src/trail/from-marks').trailFromSessionFolder(dir);
}

function cmdTrail() {
  // --marks (slice B7, LD149): the trail from the intake's session log in
  // <home>/sessions/<id>/, both witnesses on every row. --json only.
  if (args.includes('--marks')) return cmdTrailMarks();
  // The unified report: orunmila's skeptical stain PLUS the glove's complete
  // trail + lineage, both built from the one events.jsonl — one global truth.
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const rawTrail = keptTrail(sessionId, args.includes('--json') ? (s) => process.stderr.write(s + '\n') : (s) => console.log(s));
  const { reports: rawReports, fromArchive } = loadReportsForRead(sessionId);

  // --json: emit the trail model (the glove) as machine-readable JSON instead of
  // the HTML page. --facts-only drops the inferred lineage layer, leaving pure
  // recordings. Redaction (home-collapse + .orunmila/redact) is applied first,
  // exactly like the HTML path; its notice goes to stderr so stdout stays valid
  // JSON when piped.
  if (args.includes('--json')) {
    const factsOnly = args.includes('--facts-only');
    const home = !args.includes('--no-redact-home');
    const { trail, redactList } = redactForRender([], rawTrail, { home, root: process.cwd() });
    if (redactList.length) {
      process.stderr.write(`Redacting ${redactList.length} path pattern(s) from the trail (.orunmila/redact): ${redactList.join(', ')}\n`);
    }
    if (home) process.stderr.write('Home-directory prefix collapsed to ~ in the trail (disable with --no-redact-home).\n');
    const json = renderTrailJson(trail, { factsOnly });
    const out = flag('out', null);
    if (out) {
      fs.writeFileSync(out, json);
      console.log(`Wrote ${out}`);
    } else {
      process.stdout.write(json + '\n');
    }
    return;
  }

  const { reports, trail, facts } = applyRedaction(rawReports, rawTrail, sessionFactsOf(sessionId));
  const html = renderSessionHtml(sessionId, reports, trail, facts);
  const suffix = fromArchive ? `-archive-${fromArchive}` : '';
  const outPath = flag('out', path.join(process.cwd(), `orunmila-trail-${sessionId}${suffix}.html`));
  fs.writeFileSync(outPath, html);
  const t = rawTrail.totals;
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})`);
  console.log(`Wrote ${outPath}`);
  console.log(`Trail (the glove): ${t.touches} touches across ${t.artifacts} artifacts in ${t.turns} turns.`);
}

function cmdTrailMarks() {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const sessions = path.join(home, 'sessions');
  let id = flag('session', null);
  if (!id) {
    // The session whose raw log was written last.
    let best = null;
    for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
      try {
        const m = fs.statSync(path.join(sessions, name, 'raw.jsonl')).mtimeMs;
        if (!best || m > best.m) best = { name, m };
      } catch {
        /* not a session folder */
      }
    }
    id = best && best.name;
  }
  let dir;
  try {
    dir = id && path.join(sessions, sessionFolderName(id));
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir || !fs.existsSync(path.join(dir, 'raw.jsonl'))) {
    console.log(`orunmila trail --marks: no session log for ${id ? JSON.stringify(id) : 'any session'} in ${sessions}`);
    process.exitCode = 1;
    return;
  }
  if (!args.includes('--json')) {
    console.log('orunmila trail --marks: only --json is built for the session logs so far');
    process.exitCode = 2;
    return;
  }
  const home2 = !args.includes('--no-redact-home');
  const { trail } = redactForRender([], trailFromSessionFolder(dir), { home: home2, root: process.cwd() });
  const json = renderTrailJson(trail, { factsOnly: args.includes('--facts-only') });
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, json);
    console.log(`Wrote ${out}`);
  } else process.stdout.write(json + '\n');
}

function cmdDemo() {
  // The visual demo: seed a realistic sample session into an ISOLATED event log
  // (never the user's real ~/.orunmila) and render the genuine unified report
  // from it. The page is the real renderer output — every stain category and
  // every trail channel — so it's a faithful, regenerable preview, not a mock.
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demo-'));
  const prevHome = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = tmpHome;
  try {
    const { seedDemoSession, seedDemoIntake } = require('../src/demo/seed');
    const sessionId = seedDemoSession();
    seedDemoIntake(tmpHome); // R3-11: the intake's record too, so the page shows the joint figure and the watch rows
    const { witnesses, watch } = require('../src/render/session-facts').sessionFacts(tmpHome, sessionId);
    const rawTrail = trailForSession(sessionId);
    // Demo paths are already relative (src/…) and carry no real home dir, so the
    // redaction pass is a no-op here, but run it so the demo matches live output.
    const { reports, trail } = redactForRender(listSessionReports(sessionId), rawTrail, { home: true, root: process.cwd() });
    const html = renderSessionHtml(sessionId, reports, trail, { witnesses, watch }); // the judge's line left out, as before
    const outPath = flag('out', path.join(process.cwd(), 'orunmila-demo.html'));
    fs.writeFileSync(outPath, html);
    const t = rawTrail.totals;
    console.log(`Wrote ${outPath}`);
    console.log(`Demo: ${t.touches} touches across ${t.artifacts} artifacts in ${t.turns} turns — open it in a browser.`);
  } finally {
    // Restore the real home and clean up the throwaway log.
    if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

/**
 * W-D2 (2026-12-03): the standalone Sentinel's watch rows for `watch` and `watch-fs`: on unless ORUNMILA_WATCH_ROWS=0
 * (the intake's switch); a heartbeat each minute, or every ORUNMILA_WATCH_BEAT_MS (a whole number of ms, for tests).
 * Returns the option startSentinel takes and the line that says so.
 */
function watchRowsChoice() {
  const sw = require('../src/opon/intake/switches').watchRowsOn(process.env);
  const given = Number(process.env.ORUNMILA_WATCH_BEAT_MS);
  const beatMs = Number.isInteger(given) && given > 0 ? given : 60000;
  const every = beatMs % 60000 === 0 ? (beatMs === 60000 ? 'each minute' : `every ${beatMs / 60000} minutes`) : `every ${beatMs} ms`;
  return sw.on
    ? { rows: { beatMs }, line: `The Sentinel writes its watch rows to the event log: one when it starts, a heartbeat ${every}, one when it stops, so a session it watched can read Clean (${sw.from === 'environment' ? 'ORUNMILA_WATCH_ROWS=1' : 'on by default; ORUNMILA_WATCH_ROWS=0 turns them off'}).` }
    : { rows: null, line: 'The Sentinel writes no watch rows (ORUNMILA_WATCH_ROWS=0): every session reads as unproven, never clean.' };
}

/**
 * W-D5: stop the Sentinel on every signal a process can handle, so its exited row is written (Windows hands only SIGINT,
 * SIGHUP and SIGBREAK to a handler; a kill no handler sees leaves the watch read as open for twice its heartbeat plus
 * 5 s). R3e-2: no process.exit while stdout may hold the last line: the process ends once nothing holds it, or after 2 s.
 */
function stopOnSignals(stop, say) {
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      stop(`stopped by ${sig}`);
      if (say) console.log(say);
      setTimeout(() => process.exit(0), 2000).unref();
    });
  }
}

function cmdWatchFs() {
  const root = path.resolve(flag('root', process.cwd()));
  const choice = watchRowsChoice();
  console.log(`Starting Filesystem Sentinel on ${root} - leave running, Ctrl-C to stop.`);
  console.log(choice.line + '\n');
  const sentinel = startSentinel({ root, verbose: true, rows: choice.rows });
  stopOnSignals((reason) => sentinel.stop(reason), '\nFilesystem Sentinel stopped.');
}

function cmdWatch() {
  // Run the sentinel alongside report-tailing so one command gives the full
  // picture: live reports AND independent disk observation (PRD 6.4 / design §2).
  const root = path.resolve(flag('root', process.cwd()));
  const choice = watchRowsChoice();
  const sentinel = startSentinel({ root, rows: choice.rows });
  let tail = null;
  stopOnSignals((reason) => {
    sentinel.stop(reason);
    if (tail) clearInterval(tail);
  });

  // F41: the agent named is the one whose hooks this folder holds (F24's reading), never Claude Code by default.
  const agents = lensStatesShown().filter((s) => s.exists && (s.stainMap.length || s.gate.length)).map((s) => s.adapter.label);
  console.log(`Watching for new turn reports + filesystem - leave this running, work normally in ${agents.length ? agents.join(' or ') : 'your coding agent'}...`);
  console.log(choice.line + '\n');
  const seen = new Set();
  const told = new Set(); // reports already named as unreadable, so each is named once
  tail = setInterval(() => {
    const all = eventlog.readAll();
    // F20: the disk watcher's rows have session_id null (it knows no session); only a real id names a session.
    const sessions = new Set();
    for (const e of all) if (typeof e.session_id === 'string' && e.session_id) sessions.add(e.session_id);
    for (const sessionId of sessions) {
      const onUnreadable = (file, err) => {
        const key = `${sessionId}/${file}`;
        if (told.has(key)) return;
        told.add(key);
        console.error(`orunmila watch: the report ${key} could not be read yet (${err.message}); it is tried again on each tick.`);
      };
      for (const report of listSessionReports(sessionId, { onUnreadable })) {
        const key = `${sessionId}/${report.turn_id}`;
        if (!seen.has(key)) {
          seen.add(key);
          console.log(renderTurn(report));
        }
      }
    }
  }, 1500);
}

function cmdDebugTranscript() {
  const p = args[1];
  if (!p) return console.log('Usage: orunmila debug-transcript <transcript-path>');
  const lines = transcript.readLines(p);
  console.log(`${lines.length} raw lines parsed as JSON.`);
  lines.slice(-6).forEach((l, i) => {
    const norm = transcript.normalize(l);
    console.log(`--- line ${lines.length - 6 + i} ---`);
    console.log('raw keys:', Object.keys(l));
    console.log('normalized:', norm ? `${norm.role}: ${norm.text.slice(0, 120)}` : '(no extractor matched - adjust transcript.js)');
  });
}

function cmdPrune() {
  // Explicit, opt-in log rotation. The flat JSONL log is the forensic trail, so
  // we NEVER trim it automatically — only when the user runs this, and only by
  // whole sessions (keeping a partial session would corrupt its turn lineage).
  // Ship item 5 (B6w, LD165): the per-session logs are removed whole by retention instead.
  console.log('prune trims the old event log (~/.orunmila/events.jsonl). The per-session logs the intake writes are removed whole, and recorded, by `orunmila retention`, which replaces prune for them.');
  const keep = Math.max(1, parseInt(flag('keep', '20'), 10) || 20);
  const before = logSizeKB();
  const res = eventlog.pruneToRecentSessions(keep);
  if (!res.removedSessions.length) {
    console.log(`Nothing to prune: ${res.keptSessions.length} session(s) <= keep=${keep}.`);
    return;
  }
  console.log(`Pruned ${res.removedSessions.length} old session(s), kept the ${keep} most recent.`);
  console.log(`Events: ${res.before} -> ${res.after}.  Log: ${before} KB -> ${logSizeKB()} KB.`);
  console.log('Per-session reports/cache/output sidecars for removed sessions can be deleted from');
  console.log(`  ${eventlog.dataDir()}  (reports/, cache/, output/) if you no longer need them.`);
}

/**
 * `orunmila retention --keep-days N [--yes]` — retention replaces `prune` for the
 * per-session logs (slice B6w, LD165; brief v4 line 348; test 45; N4). It lists
 * the session folders in <home>/sessions/ whose last record is older than N
 * days, and with --yes removes each whole, the removal written first to
 * <home>/retention.jsonl (src/opon/ledger/retention.js). A session the running
 * intake holds is never removed. N comes from --keep-days, else
 * ORUNMILA_RETENTION_DAYS; with neither nothing is removed. Exit 0 done or
 * nothing due, 1 something due without --yes or a removal refused, 2 no period.
 */
function cmdRetention() {
  const { plan, retire, readRetentionLog } = require('../src/opon/ledger/retention');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const sessionsDir = path.join(home, 'sessions');
  const logFile = path.join(home, 'retention.jsonl');
  const given = flag('keep-days', process.env.ORUNMILA_RETENTION_DAYS || null);
  if (given === null || !/^[1-9][0-9]*$/.test(String(given))) {
    console.error('Usage: orunmila retention --keep-days N [--yes]   (or ORUNMILA_RETENTION_DAYS=N), N whole days, at least 1.');
    console.error('Nothing is removed until you choose a period.');
    process.exitCode = 2;
    return;
  }
  const keepDays = Number(given);
  const log = readRetentionLog(logFile);
  if (!log.ok) {
    console.log(`Nothing removed: ${log.words}. Retention stops until the log is looked at.`);
    process.exitCode = 1;
    return;
  }
  let held = [];
  try {
    held = JSON.parse(fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8'));
  } catch {
    /* no held list: the intake holds nothing */
  }
  const holding = new Set(Array.isArray(held) ? held : []);
  const old = fs.existsSync(sessionsDir) ? plan({ sessionsDir, keepDays, now: new Date().toISOString() }) : [];
  for (const id of old.filter((x) => holding.has(x))) console.log(`Kept ${id}: the running intake holds it.`);
  const due = old.filter((x) => !holding.has(x));
  if (!due.length) {
    console.log(`No session log is older than ${keepDays} day(s) in ${sessionsDir}.`);
    return;
  }
  if (!args.includes('--yes')) {
    console.log(`These session logs are older than ${keepDays} day(s); --yes removes each one whole, recorded first in ${logFile}:`);
    for (const id of due) console.log(`  ${id}`);
    process.exitCode = 1;
    return;
  }
  let refused = 0;
  for (const id of due) {
    const r = retire({ sessionsDir, id, logFile, reason: `older than ${keepDays} day(s)` });
    if (r.ok) console.log(`Removed ${id} (retention record ${r.seq}${r.finished ? ', a removal cut short, finished' : ''}).`);
    else {
      refused++;
      console.log(`Kept ${id}: ${r.reason}`);
    }
  }
  console.log(`Retention log: ${readRetentionLog(logFile).words}.`);
  if (refused) process.exitCode = 1;
}

function cmdLog() {
  // The user's two explicit choices for a log written before 0.2.2 (legacy.js).
  // Nothing here runs from a hook, and delete refuses without --yes.
  const sub = args[1];
  const dir = eventlog.dataDir();
  if (sub === 'redact') {
    const res = legacy.redactAll(dir);
    const log = res.log ? `${res.log.changed} of ${res.log.lines} event lines changed` : 'no event log found';
    console.log(`Redacted ${dir}: ${log}; ${res.files_changed} of ${res.files_scanned} other stored files changed.`);
    console.log('Known secret formats only: an unknown format can survive. Rotate any credential you know an agent saw.');
    return;
  }
  if (sub === 'delete') {
    const targets = legacy.deletionTargets(dir);
    if (!args.includes('--yes')) {
      console.log(targets.length ? 'This would permanently delete:' : `Nothing to delete in ${dir}.`);
      for (const t of targets) console.log(`  ${t}`);
      if (targets.length) console.log('Re-run as `orunmila log delete --yes` to delete. Your laws.json is kept.');
      process.exitCode = targets.length ? 1 : 0; // R3e-2: never process.exit after a list: a pipe may not have taken it yet
      return;
    }
    const removed = legacy.deleteAll(dir);
    console.log(`Deleted ${removed.length} item(s) from ${dir}. Your laws.json is kept.`);
    return;
  }
  console.error('Usage: orunmila log redact | orunmila log delete [--yes]');
  process.exit(1);
}

function cmdStats() {
  const stats = computeStats();
  console.log(formatStats(stats));
  // F32: stats counts the old path's turn reports; the session logs with none are named, never left out silently.
  let reported = [];
  try {
    reported = fs.readdirSync(path.join(eventlog.dataDir(), 'reports'));
  } catch {
    /* no reports folder: no session has a turn report */
  }
  const known = new Set(reported);
  const only = loggedSessions().filter((s) => !known.has(s.name)).length;
  if (only) console.log(`\n${only} session ${only === 1 ? 'log is' : 'logs are'} in ${path.join(orunmilaHome(), 'sessions')} with no turn report: not counted here. Each one's report: orunmila report --verdicts --session ID`);
}

function cmdRescore() {
  const dryRun = args.includes('--dry-run');
  if (dryRun) console.log('Rescore (dry run — no files written):\n');
  else console.log('Re-reconciling every persisted report with the current engine.\n');
  const result = rescoreAll({ dryRun, logger: (line) => console.log(line) });
  console.log();
  if (!result.turns) {
    console.log('No persisted reports to rescore.');
    return;
  }
  console.log(`Sessions: ${result.sessions}    Turns: ${result.turns}`);
  if (result.archive) console.log(`Originals archived to: ~/.orunmila/archive/${result.archive}/`);
  console.log('\nAggregate totals (before → after):');
  for (const k of RESCORE_KEYS) {
    const b = result.before[k];
    const a = result.after[k];
    const d = a - b;
    const dStr = d > 0 ? `+${d}` : `${d}`;
    console.log(`  ${k.padEnd(24)} ${String(b).padStart(6)} → ${String(a).padStart(6)}  (${dStr})`);
  }
  if (result.archive) {
    console.log(`\nInspect originals any time with:`);
    console.log(`  orunmila report --archive ${result.archive} [--session ID]`);
    console.log(`  orunmila html   --archive ${result.archive} [--session ID]`);
    console.log(`  orunmila trail  --archive ${result.archive} [--session ID]`);
  }
}

function cmdArchives() {
  const archives = listArchives();
  if (!archives.length) {
    console.log('No archives yet. Run `orunmila rescore` to create one.');
    return;
  }
  console.log(`Archived rescore snapshots (~/.orunmila/archive/):\n`);
  for (const a of archives) {
    const m = a.manifest || {};
    console.log(`  ${a.stamp}    turns: ${m.turns ?? '?'}    sessions: ${m.sessions ?? '?'}    engine: ${m.engine_before ?? '?'} → ${m.engine_after ?? '?'}`);
  }
  console.log(`\nUse with any inspection command:  orunmila report|html|trail --archive <stamp>`);
}

/**
 * orunmila laws [--check] [--session ID] [--json]
 *
 * Without --check: print the law set actually in force and where each law came
 * from. This is the surface the installer will reuse — a user should never have
 * to guess which rules are watching them, or which file to edit to change one.
 *
 * With --check: run those laws over a captured session, read-only. No hook, no
 * blocking, no writes. It is how a law set is measured against real work BEFORE
 * anyone decides it is trustworthy enough to interrupt an agent.
 */
function cmdLaws() {
  const dim = (s) => `\x1b[2m${s}\x1b[0m`;
  const { loadLaws, activeLaws } = require('../src/laws/load');
  const root = path.resolve(flag('root', process.cwd()));
  const { laws, errors, layers } = loadLaws({ root });

  if (errors.length) {
    console.log(`\x1b[31m${errors.length} problem(s) loading your laws — these rules are NOT in force:\x1b[0m`);
    for (const e of errors) console.log(`  - ${e}`);
    console.log('');
  }

  // --init: scaffold the caller's own layer-5 file. Written as a WORKING
  // example rather than an empty stub, because the first thing anyone wants is
  // to retune a canon law, and the patch-by-id form is the non-obvious part.
  if (args.includes('--init')) {
    const { lawPaths } = require('../src/laws/load');
    const userFile = !args.includes('--project');
    const target = userFile ? lawPaths({ root }).user : lawPaths({ root }).project;
    if (fs.existsSync(target)) {
      console.log(`${target} already exists — not overwriting it.`);
      console.log('Edit it directly, or see what is currently in force with: orunmila laws');
      return;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      JSON.stringify(
        {
          $comment:
            'Your own laws (layer 5). These sit on top of orunmila\'s canon (layer 4). An entry with a "detect" block defines a new law; an entry with only an "id" patches the canon law of that id. See: orunmila laws',
          laws: [
            {
              $comment: 'Patch a canon law without restating it — severity and enabled are the useful fields.',
              id: 'no-grep-as-basis',
              severity: 'warn',
            },
            {
              $comment: 'A law of your own. Lexical laws are regexes over your agent\'s claim text, its commands, or your prompt.',
              id: 'example-house-rule',
              title: 'Say what this project actually does',
              severity: 'warn',
              enabled: false,
              detect: { kind: 'lexical', scope: 'claim', patterns: ['\\bvercel\\b'], unless: [] },
              message: 'This project does not deploy to Vercel.',
              remedy: 'Check where it actually deploys before saying so.',
            },
          ],
        },
        null,
        2
      ) + '\n',
      // Your own file lives in the data dir, which is owner-only since 0.2.2. A
      // project file is repo config, so it keeps the default mode.
      userFile ? { mode: 0o600 } : {}
    );
    console.log(`Wrote ${target}`);
    console.log('It ships with one patch and one disabled example — edit both, then run: orunmila laws');
    return;
  }

  if (!args.includes('--check')) {
    const active = activeLaws(laws);
    console.log(`Laws in force: ${active.length} of ${laws.length} defined.\n`);
    console.log('Layers (later files override earlier ones by law id):');
    for (const l of layers) {
      const label = l.key === 'canon' ? 'canon   ' : l.key === 'user' ? 'yours   ' : 'project ';
      const state = l.present ? `${String(l.contributed).padStart(2)} law(s)` : '  absent';
      console.log(`  layer ${l.layer}  ${label}  ${state}   ${l.file}`);
    }
    console.log('\nWrite your own laws in either layer-5 file above. To retune one of the');
    console.log('canon laws without restating it, add an entry with just its id:');
    console.log('  { "id": "no-uncertainty-as-fact", "severity": "block" }\n');

    for (const law of laws) {
      const sev = law.severity === 'block' ? '\x1b[31mblock\x1b[0m' : '\x1b[33mwarn \x1b[0m';
      const off = law.enabled ? '' : dim('  (disabled)');
      console.log(`  [${sev}] ${law.id.padEnd(34)} ${law.title}${off}`);
      const how = law.kind === 'evidentiary' ? `evidentiary: ${law.rule}` : `lexical: ${law.rawPatterns.length} pattern(s) over ${law.scope}`;
      console.log(dim(`            ${how}   ·   layer ${law.layer}`));
      if (law.patchedBy) console.log(dim(`            overridden by ${law.patchedBy.join(', ')}`));
      if (law.remedy) console.log(dim(`            → ${law.remedy}`));
    }
    return;
  }

  // --check: replay the laws over a real session.
  const { evaluateTurn } = require('../src/laws/evaluate');
  // The same switches the live gate reads, so a replay judges as the gate did.
  const { strictProofEnabled, sessionReceiptsEnabled, priorTurnEvents, readContentEnabled, contentReader, admissionsEnabled } = require('../src/laws/gate');
  const strictProof = strictProofEnabled();
  const admissions = admissionsEnabled(); // G3, G4 (LD416): an admission is graded by the green law alone
  const sessionReceipts = sessionReceiptsEnabled(); // G1 (LD416): the earlier turns' reads, writes and output count
  const reader = readContentEnabled() ? contentReader() : null; // GATE3b (LD416): a phrase quoted from a file read in full
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const events = eventlog.readSession(sessionId);
  // F32: this replays the old event log; a session only in its session log has its law gate's results in the report.
  if (!events.length && sessionLogDir(sessionId)) {
    const note = `This session is only in its session log, and this replays the old event log. Its law gate's results: orunmila report --verdicts --session ${sessionId}`;
    if (args.includes('--json')) process.stderr.write(note + '\n');
    else console.log(note + '\n');
  }
  const byTurn = eventlog.groupByTurn(events.filter((e) => e.turn_id));
  const active = activeLaws(laws);

  const out = { session_id: sessionId, laws_in_force: active.length, turns: [] };
  let claimed = 0;
  let flagged = 0;
  let blocked = 0;

  for (const [turnId, turnEvents] of byTurn) {
    const prompt = turnEvents.find((e) => e.type === eventlog.TYPES.USER_PROMPT);
    // Judge EVERY claim in the turn. Historical sessions captured before the
    // turn-boundary fix folded several responses into one turn_id, and taking
    // only the first left the later ones unjudged entirely.
    const claims = turnEvents.filter((e) => e.type === eventlog.TYPES.TURN_CLAIM && e.text && String(e.text).trim());
    for (const claim of claims) {
    claimed++;
    const res = evaluateTurn({
      claimText: String(claim.text),
      promptText: prompt && prompt.text ? String(prompt.text) : '',
      turnEvents,
      laws: active,
      strictProof,
      claimsBlock: process.env.ORUNMILA_CLAIMS_BLOCK === '1',
      priorEvents: sessionReceipts ? priorTurnEvents(events, turnId) : null, // G1 (LD416)
      contentReader: reader, // GATE3b (LD416)
      admissions, // G3, G4 (LD416)
    });
    if (!res.findings.length) continue;
    flagged++;
    if (res.blocking.length) blocked++;
    out.turns.push({ turn_id: turnId, receipts: res.receipts, findings: res.findings });
    }
  }

  // The replay above cannot see what the live gate declined to judge; its own
  // per-turn records can (brief Step 5: skips are counted and reported).
  const live = require('../src/laws/gate').liveGateCounts(sessionId, {
    claims: events.filter((e) => e.type === eventlog.TYPES.TURN_CLAIM),
  });
  out.live_gate = live;

  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    return;
  }

  console.log(`Session ${sessionId} — ${active.length} law(s) over ${claimed} claimed turn(s).\n`);
  for (const t of out.turns) {
    console.log(`\x1b[1m${t.turn_id}\x1b[0m ${dim(`(receipts: ${t.receipts.full} full, ${t.receipts.weak} weak, ${t.receipts.passing_commands} passing cmd, ${t.receipts.unreliable_commands} laundered)`)}`);
    for (const f of t.findings) {
      const sev = f.severity === 'block' ? '\x1b[31mblock\x1b[0m' : '\x1b[33mwarn \x1b[0m';
      console.log(`  [${sev}] ${f.law_id}`);
      if (f.evidence.text) console.log(dim(`          "${String(f.evidence.text).replace(/\s+/g, ' ').slice(0, 150)}"`));
      if (f.remedy) console.log(dim(`          → ${f.remedy}`));
    }
    console.log('');
  }
  console.log(`${flagged} turn(s) raised a finding; ${blocked} would block.`);
  console.log(
    `Live gate: ${live.checked} turn(s) checked, ${live.skipped} skipped ` +
      `(${live.skipped_unconfirmed} with no confirmed text, ${live.skipped_repeat} repeating the last claim), ${live.blocked} blocked.` +
      ` ${live.unrecorded} claimed turn(s) have no gate record of their own.` +
      (live.recorded ? '' : ' The gate left no record for this session.') +
      (live.unreadable ? ` ${live.unreadable} record(s) could not be read.` : '')
  );
  console.log(dim('Findings are heuristic — they read prose, not facts. They sit beside the glove, never inside it.'));
}

function cmdAgents() {
  console.log('Supported agents (use with: orunmila install --agent <id>):\n');
  for (const a of listAgents()) {
    const adapter = getAdapter(a.id);
    console.log(`  ${a.id.padEnd(12)} ${a.label}  (config: ${adapter.config.dir}/${adapter.config.file})`);
  }
}

// Parse --include (and the --include-text shorthand). Comma-separated.
function parseIncludes() {
  const out = new Set();
  if (args.includes('--include-text')) out.add('claim_text');
  const i = args.indexOf('--include');
  if (i !== -1 && args[i + 1] && !args[i + 1].startsWith('--')) {
    for (const f of String(args[i + 1]).split(',').map((s) => s.trim()).filter(Boolean)) {
      out.add(f);
    }
  }
  return Array.from(out);
}

// Look up the agent id captured by the install hooks — best-effort. The
// event log carries `agent_id` when available; fall back to the most
// recently installed adapter on disk, then to null.
function detectAgent() {
  try {
    const all = eventlog.readAll();
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i] && all[i].agent_id) return String(all[i].agent_id);
    }
  } catch { /* ok */ }
  return null;
}

function cmdJson() {
  const sessionId = keptSessionId();
  if (!sessionId) {
    console.error('No sessions captured yet.');
    process.exit(1);
  }
  const turn = flag('turn', null);
  const include = parseIncludes();
  const home = !args.includes('--no-redact-home');
  // K6 (LD218): the odù log's feedback with ORUNMILA_FEEDBACK_FROM_ODU=1, or both with --side-by-side; else the old path, unchanged.
  const fromOdu = process.env.ORUNMILA_FEEDBACK_FROM_ODU === '1';
  const both = args.includes('--side-by-side');
  // F32 (brief v4 line 747): a session the old log has no event or report for, with a session log and an odù log,
  // gets the verdicts' feedback, the same 1.0 shape (BB9), with a notice on stderr so stdout stays JSON.
  let fallback = false;
  if (!both && !fromOdu && process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS !== '1' && !flag('archive', null)) {
    const dir = sessionLogDir(sessionId);
    if (dir && fs.existsSync(path.join(dir, 'odu.jsonl')) && !listSessionReports(sessionId).length && !eventlog.readSession(sessionId).length) {
      fallback = true;
      process.stderr.write(`${fromLogNote(dir)} This is the verdicts' feedback (ORUNMILA_FEEDBACK_FROM_VERDICTS=1).\n`);
    }
  }
  const oldJson = () => {
    const { reports } = loadReportsForRead(sessionId);
    const events = eventlog.readSession(sessionId);
    return renderJson({ sessionId, agent: detectAgent(), reports, events, turn, include, redactOpts: { home, root: process.cwd() } });
  };
  const oduJson = () => {
    const { feedbackFromOdu } = require('../src/opon/feedback/from-odu');
    const { sessionFolderName } = require('../src/opon/intake/paths');
    const file = path.join(eventlog.dataDir(), 'sessions', sessionFolderName(sessionId), 'odu.jsonl');
    if (!fs.existsSync(file)) {
      console.error(`No odù log for session ${sessionId} (${file}): the intake writes one only with ORUNMILA_OPON_LIVE=1.`);
      process.exit(1);
    }
    // F7 (LD248): the old path's generated_at is its latest event's time; here, the latest observed_at of the raw log beside
    // the odù log. F15 (LD287): read a line at a time, never as one string (a raw log can pass V8's longest, about 512 MB).
    const generatedAt = fs.existsSync(path.join(path.dirname(file), 'raw.jsonl')) ? require('../src/verify/session').latestObservedAt(path.dirname(file)) : null;
    return feedbackFromOdu({ sessionId, agent: detectAgent(), oduText: fs.readFileSync(file, 'utf8'), turn, include, generatedAt, redactOpts: { home, root: process.cwd() } });
  };
  // BB9 (LD273): the verdicts' feedback with ORUNMILA_FEEDBACK_FROM_VERDICTS=1, in the same 1.0 shape; with --side-by-side, beside the old path's.
  const fromVerdicts = process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS === '1' || fallback;
  const verdictJson = () => {
    const { checkLog } = require('../src/verify/session');
    const { sessionFolderName } = require('../src/opon/intake/paths');
    const { feedbackFromVerdicts } = require('../src/babalawo/report/feedback');
    const dir = path.join(eventlog.dataDir(), 'sessions', sessionFolderName(sessionId));
    const raw = checkLog(dir, 'raw');
    const oduFile = path.join(dir, 'odu.jsonl');
    if (!raw.ok || !fs.existsSync(oduFile)) {
      console.error(`No verified raw log and odù log for session ${sessionId} in ${dir}: the verdicts' feedback needs both (ORUNMILA_OPON_LIVE=1).`);
      process.exit(1);
    }
    const recs = raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec);
    const oduText = fs.readFileSync(oduFile, 'utf8');
    const vFile = path.join(dir, 'verdict.jsonl');
    const judgedNow = !fs.existsSync(vFile);
    let verdictText;
    if (judgedNow) {
      const j = require('../src/babalawo').judge({ header: recs[0], oduText });
      if (!j.ok) {
        console.error(j.words);
        process.exit(1);
      }
      verdictText = j.text;
    } else verdictText = fs.readFileSync(vFile, 'utf8');
    const generatedAt = recs.reduce((a, r) => (typeof r.observed_at === 'string' && (a === null || r.observed_at > a) ? r.observed_at : a), null);
    return feedbackFromVerdicts({ sessionId, agent: detectAgent(), header: recs[0], marks: recs.slice(1), oduText, verdictText, judgedNow, generatedAt, turn, include, redactOpts: { home, root: process.cwd() } });
  };
  let json;
  if (both) {
    const { sideBySide } = require('../src/opon/feedback/from-odu');
    const old = JSON.parse(oldJson());
    const odu = fromVerdicts ? verdictJson() : oduJson();
    json = JSON.stringify({ old, [fromVerdicts ? 'verdicts' : 'odu']: odu, compare: sideBySide(old, odu) }, null, 2);
  } else json = fromVerdicts ? JSON.stringify(verdictJson(), null, 2) : fromOdu ? JSON.stringify(oduJson(), null, 2) : oldJson();
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, json);
    console.log(`Wrote ${out}`);
  } else {
    process.stdout.write(json + '\n');
  }
}

function cmdFeedback() {
  const sessionId = keptSessionId();
  if (!sessionId) {
    console.error('No sessions captured yet.');
    process.exit(1);
  }
  const include = parseIncludes();
  const home = !args.includes('--no-redact-home');
  const dir = flag('dir', path.join(process.cwd(), '.orunmila-feedback'));
  const { reports } = loadReportsForRead(sessionId);
  const events = eventlog.readSession(sessionId);
  // F32: the drop file comes from the old log; the same cases from a session only in its session log are another command.
  if (!events.length && sessionLogDir(sessionId)) process.stderr.write(`This session is only in its session log, and feedback reads the old event log, so it has no cases here. The same cases from its verdicts: ORUNMILA_FEEDBACK_FROM_VERDICTS=1 orunmila json --session ${sessionId}\n`);
  const { file, payload } = feedback.writeFeedback({
    sessionId,
    agent: detectAgent(),
    reports,
    events,
    dir,
    include,
    redactOpts: { home, root: process.cwd() },
  });
  console.log(`Wrote ${file}`);
  console.log(`Cases: ${payload.cases.length} (claim_text included: ${payload.included_fields.includes('claim_text') ? 'yes' : 'no'})`);
  if (!payload.included_fields.includes('claim_text')) {
    console.log(`Re-run with --include claim_text to make these cases corpus-runnable.`);
  }
  console.log(`Drop folder INDEX: ${path.join(path.dirname(file), '..', 'INDEX.md')}`);
}

function cmdFeedbackImport() {
  const dir = flag('dir', path.join(process.cwd(), '.orunmila-feedback'));
  const corpusDir = flag('corpus', path.join(process.cwd(), 'test', 'cases', 'precision'));
  const force = args.includes('--force');
  const stats = feedback.importFeedback({
    dir, corpusDir, force,
    logger: (line) => console.log(line),
  });
  console.log(`\nRead: ${stats.read}    Written: ${stats.written}    Skipped: ${stats.skipped}`);
  if (stats.skipped) {
    console.log('Skips:');
    for (const r of stats.skippedReasons) console.log(`  - ${r}`);
  }
}

/**
 * `orunmila verify <session-folder> [--json]` — check a session log folder end
 * to end (src/verify/session.js) and answer in plain words. Exit 0 intact,
 * 1 broken, 2 usage. The folder format is Phase 1's; the intake writes it
 * (`orunmila intake`, `install --intake`).
 */
function cmdVerify() {
  if (args.includes('--updates')) {
    // PM2a (Q44 (a), LD329): the update log in Orunmila's home, hash-chained, each record against its schema.
    const { readUpdatesLog, updatesFile } = require('../src/opon/ledger/updates');
    const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
    const r = readUpdatesLog(home);
    console.log(`${updatesFile(home)}: ${r.words}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  const dir = args[1] && !args[1].startsWith('--') ? args[1] : null;
  if (!dir) {
    console.error('Usage: orunmila verify <session-folder> [--json]');
    process.exit(2);
  }
  const { verifySession } = require('../src/verify/session');
  const r = verifySession(path.resolve(dir));
  if (args.includes('--json')) process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else console.log(r.words);
  process.exitCode = r.ok ? 0 : 1;
}

/**
 * `orunmila leak-check [--root dir] [--path p]...` — search everything Orunmila
 * stored, and the report files it wrote, for the exact values of the project's
 * `.env` files (LD93, LD95). Run by hand: nothing runs it automatically.
 * Prints names, never values. Exit 0 none found, 1 found, 2 nothing checked, a
 * path not read, or a failure.
 */
function cmdLeakCheck() {
  try {
    leakCheck();
  } catch (err) {
    // The code only: an error's message is never printed, so it cannot carry a value.
    console.log(`leak-check failed (${(err && (err.code || err.name)) || 'error'}): nothing reliable was checked.`);
    process.exitCode = 2;
  }
}

function leakCheck() {
  const lc = require('../src/opon/intake/leak-check');
  // Every argument is --root <dir> or --path <file-or-folder>; anything else
  // (--path=x, a typo) is refused, so a path is never dropped in silence.
  const paths = [];
  let root = process.cwd();
  for (let i = 1; i < args.length; i++) {
    const value = args[i + 1];
    if ((args[i] !== '--path' && args[i] !== '--root') || !value || value.startsWith('--')) {
      console.log(`Usage: orunmila leak-check [--root dir] [--path file-or-folder]...  (not understood: ${args[i]})`);
      process.exitCode = 2;
      return;
    }
    if (args[i] === '--path') paths.push(path.resolve(value));
    else root = value;
    i++;
  }
  root = path.resolve(root);
  const { entries, files: envFiles, unreadable: envUnread, sources } = lc.readEnvEntries(root);
  for (const u of envUnread) console.log(`NOT READ  ${u}`);
  if (!entries.length) {
    console.log(envFiles.length
      ? `No value in ${envFiles.join(', ')} can be checked (it needs 8+ characters, or 4+ under a secret name; true, false, null, undefined and the like are not looked for).`
      : `No readable .env file in ${root}: there is nothing to check against.`);
    console.log('Nothing was checked.');
    process.exitCode = 2;
    return;
  }
  // The data dir by the same rule as eventlog.dataDir(), which would create it.
  const data = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const targets = lc.defaultTargets({ dataDir: data, root });
  for (const p of paths) targets.push({ path: p, required: true });
  const r = lc.scan(targets, entries, { skip: sources });
  const unread = [...envUnread, ...r.unreadable];
  console.log(`Checked ${entries.length} value(s) from ${envFiles.join(', ')} in ${root}`);
  console.log(`against ${r.files} file(s): the data dir ${data}, report files in the root, and each --path.`);
  for (const h of r.hits) {
    console.log(`\x1b[31mLEAK\x1b[0m  ${h.file} line ${h.line}, byte ${h.byte}  ${h.names.join(', ')} (${h.length} characters), ${h.count} time(s) in this file`);
  }
  for (const u of r.unreadable) console.log(`NOT READ  ${u}`);
  console.log('Not checked: anything printed to the terminal or piped (trail --json, json without --out). Pass a saved copy with --path.');
  if (r.hits.length) {
    const files = new Set(r.hits.map((h) => h.file)).size;
    console.log(`\n${r.hits.length} value(s) found in ${files} file(s). Values are never printed.`);
    console.log('Rotate each secret named above. `orunmila log redact` removes known formats only, not these values.');
    process.exitCode = 1;
    return;
  }
  if (!r.files) {
    console.log('\nNo file was checked: there is no data dir, report file or --path to read.');
    process.exitCode = 2;
    return;
  }
  if (unread.length) {
    console.log(`\nNo value found, but ${unread.length} path(s) were not read, so this is not a clean result.`);
    process.exitCode = 2;
    return;
  }
  console.log('\nNo value found.');
}

/**
 * `orunmila intake run|start|status|stop` — the intake server (slice B1e,
 * LD132): one per machine, on a Unix socket in Orunmila's home. `run` serves in
 * the foreground (what a launch agent runs); `start` runs it detached and waits
 * up to 5 s for it to answer; `status` exits 0 when one answers, 1 when none
 * does; `stop` asks it to stop over its socket (TE2, LD283; SIGTERM after 2 s for an intake from before TE2) and
 * waits for it to go. A signal no one asked for is recorded as tampering and exits 1, so the launch agent restarts it.
 * Nothing sends to it yet: the hooks' sender is slice B2.
 */
/**
 * PM2c3 (LD334): what node runs for `intake run`: the starter and the current version's CLI, when `install` made them
 * (so a restart runs the version an update switched to), else this copy.
 */
function intakeArgv(home, sub = 'run') {
  const starter = path.join(home, 'bin', 'orunmila-start.js');
  const { starterTarget } = require('../src/runtime/install');
  return fs.existsSync(starter) && starterTarget(starter, 'bin/orunmila.js').ok ? [starter, 'bin/orunmila.js', 'intake', sub] : [__filename, 'intake', sub];
}

async function cmdIntake() {
  const { createServer, intakePaths, readInstallKey, statusOf, intakePort } = require('../src/opon/intake/server');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const p = intakePaths(home);
  const sub = args[1];
  const waitFor = async (cond, ms = 5000) => {
    for (let end = Date.now() + ms; Date.now() < end; ) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return cond();
  };
  if (sub === 'run') {
    const { createRouter } = require('../src/opon/intake/router');
    const { nowMono } = require('../src/opon/intake/mono');
    const { judgeOn, livePathOn, switchesFile, logGuardOn, peerBusyOn, vcsMarksOn, commandFactsOn, guardUnrestoredOn, lawsLockOn, tripwireRuntimeOn, watchRowsOn, followOutsideOn, watchMemoryOn } = require('../src/opon/intake/switches');
    const judge = judgeOn(process.env, home); // BJ1 (LD326): the install's switch, the environment winning where set
    const livePath = livePathOn(process.env, home); // F38 (LD382): ORUNMILA_OPON_LIVE where set, else the judge's switch
    const logGuard = logGuardOn(process.env); // MR7: on unless ORUNMILA_LOG_GUARD=0
    const peerBusy = peerBusyOn(process.env); // PB1: on unless ORUNMILA_PEER_BUSY=0
    const vcsMarks = vcsMarksOn(process.env); // DF1 (LD395): on unless ORUNMILA_VCS_MARKS=0
    const commandFacts = commandFactsOn(process.env); // DF1 (LD395): on unless ORUNMILA_COMMAND_FACTS=0
    const guardUnrestored = guardUnrestoredOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_GUARD_UNRESTORED=0
    const lawsLock = lawsLockOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_LAWS_LOCK=0
    const tripwireRuntime = tripwireRuntimeOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_TRIPWIRE_RUNTIME=0
    const watchRows = watchRowsOn(process.env); // W1 (R3-D17): the Sentinel's own rows; on unless ORUNMILA_WATCH_ROWS=0
    const followOutside = followOutsideOn(process.env, home); // W2 (R3-D21): the user's choice, off until made
    const watchMemory = watchMemoryOn(process.env, home); // W2 (R3-D21): the user's choice, off until made
    const router = createRouter({
      home,
      clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }),
      checkSender: require('../src/opon/intake/peer').isAgentProgram, // the pid runs claude (LD139)
      codeRoot: path.join(__dirname, '..', 'src'),
      orunmilaVersion: require('../package.json').version,
      installKey: readInstallKey(home),
      sentinel: true, // the Sentinel runs inside the intake (B4, LD145)
      watchRows: watchRows.on, // W1 (R3-D17): started, heartbeat and exited rows per watched folder in each session's log
      followOutside: followOutside.on, // W2 (R3-D21): follow a folder outside the project the agent writes in
      watchMemory: watchMemory.on, // W2 (R3-D21): watch the agent's memory folder
      baseline: livePath.on, // the Ọpọ́n's live path: the baseline at session start (N1b, LD170), stations 2-6 and odu.jsonl (L1c, LD200); ORUNMILA_OPON_LIVE where set, else on with the judge (F38)
      guard: logGuard.on, // TE1 (LD279): every session's logs watched for a change Orunmila did not make, and put back; on by default since MR7
      guardUnrestored: guardUnrestored.on, // SEC3b (LD415): a log whose copy was changed too is still marked; on by default since R3-3
      lawsLock: lawsLock.on, // SEC5 (LD415), SEC5c: the user's own law file and config.laws_lock in each header; on by default since R3-3
      judge: judge.on, // the judge at each closeout (BB6), only when switched on (BJ1: install --with-judge, or ORUNMILA_JUDGE_LIVE=1; Q38)
      // Q12 (a) (LD289): extra folders the Sentinel watches, absolute paths joined by the path delimiter (none by default)
      watchExtra: (process.env.ORUNMILA_WATCH_EXTRA || '').split(path.delimiter).filter((x) => x && path.isAbsolute(x)),
      asyncStart: process.env.ORUNMILA_ASYNC_START === '1', // SN1 (LD294): a session's start off the intake's thread (F16)
      peerBusy: peerBusy.on, // AT1b (LD330): a peer's working time noted in each session's log; on by default since PB1
      vcsMarks: vcsMarks.on, // VC1 (LD372, test 60): git, PR and CI state on a command's mark; on by default since DF1 (LD395)
      commandFacts: commandFacts.on, // CF1-CF5 (LD385): a command's own facts, the tripwire and the transcript check; on by default since DF1 (LD395)
      // T32 (LD374, test 32): past this many paths waiting at once, the Sentinel drops the flood and writes a gap; no limit unless set
      sentinelMaxPending: Number.isInteger(Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING)) && Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING) > 0 ? Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING) : undefined,
    });
    // TE2 (LD283): a stop asked for comes over the socket (`orunmila intake stop`) and exits 0; a signal with no ask is
    // a tampered mark in every held session, kept in last-stop.json for the next start's gap, and exits 1, so the
    // launch agent (KeepAlive SuccessfulExit false) starts the intake again.
    // W4a (LD343): a kill no handler sees, a crash and a reboot are told apart at this start, from the notes the last run
    // left (src/opon/intake/prior-end.js): run.json while it ran, last-stop.json for a handled signal or a crash.
    const ends = require('../src/opon/intake/prior-end');
    const lastStop = ends.lastStopFile(p.dir);
    const runFile = ends.runNote(p.dir);
    const readNote = (f) => {
      try {
        return JSON.parse(fs.readFileSync(f, 'utf8'));
      } catch {
        return null; // none kept
      }
    };
    const resumeAlso = ends.priorEnd({ lastStop: readNote(lastStop), run: readNote(runFile), bootNow: ends.bootTime() });
    let stopping = false;
    let server = null;
    const ranOut = () => fs.rmSync(runFile, { force: true }); // a stop this intake makes itself: nothing to tell at the next start
    const onStop = async (reason) => {
      if (stopping) return;
      stopping = true;
      // SEC1 (LD415): the line `orunmila intake stop` sends is the line anything else running as this user can send, so
      // a stop over the socket is a mark in every held session (router.stop, socket) and a note the next start names
      // (prior-end.js); it still exits 0, so the launch agent and the keeper read it as a stop asked for (D-SEC1-b).
      const held = router.held().length;
      await server.stop(`stopped as asked: ${reason}`, { socket: true });
      fs.writeFileSync(lastStop, JSON.stringify({ socket: true, at: new Date().toISOString(), held }) + '\n', { mode: 0o600 });
      ranOut();
      process.exit(0);
    };
    server = createServer({ home, router, httpPort: intakePort(), onStop, resumeAlso, version: require('../package.json').version });
    const r = await server.start();
    if (!r.ok) {
      console.error(`orunmila intake: ${r.reason}`);
      process.exit(r.code === 'running' ? 3 : 1);
    }
    fs.rmSync(lastStop, { force: true }); // named once, in this start's gaps
    fs.writeFileSync(runFile, JSON.stringify({ pid: process.pid, boot: ends.bootTime(), started_at: new Date().toISOString() }) + '\n', { mode: 0o600 }); // W4a
    process.on('uncaughtException', (e) => {
      // W4a: a crash leaves its own note, so the next start says it crashed, never that it was killed.
      try {
        fs.writeFileSync(lastStop, JSON.stringify({ crash: String((e && e.message) || e).slice(0, 300), at: new Date().toISOString() }) + '\n', { mode: 0o600 });
        ranOut();
      } finally {
        console.error(e);
        process.exit(1);
      }
    });
    console.log(`orunmila intake: listening on ${r.sock} (pid ${process.pid})` + (r.squat ? `; another process held the socket: recorded in ${p.errors}` : ''));
    console.log(r.http.listening ? `orunmila intake: HTTP on 127.0.0.1:${r.http.port}` : `orunmila intake: HTTP port 127.0.0.1:${r.http.port} is held by another process (recorded in ${p.errors}); tried again every second`);
    const why = judge.from === 'environment' ? `ORUNMILA_JUDGE_LIVE=${judge.on ? 1 : 0}` : judge.from === 'switch' ? `the switch in ${switchesFile(home)}` : 'turn it on with: orunmila install --with-judge';
    console.log(`orunmila intake: the judge is ${judge.on ? 'on' : 'off'} (${why})`);
    // F38: the record the judge reads, and why it is on or off; a judge with none says it has nothing to judge.
    if (judge.on && !livePath.on) console.log('orunmila intake: the judge has no record to judge (ORUNMILA_OPON_LIVE=0): no odù log is written, so no session is judged');
    else if (livePath.on) console.log(`orunmila intake: the record the judge reads is on (${livePath.from === 'environment' ? 'ORUNMILA_OPON_LIVE=1' : 'the judge is on'}): a baseline at each session's start, and its odù log`);
    const dflt = (name, sw) => (sw.from === 'environment' ? `${name}=${sw.on ? 1 : 0}` : `on by default; ${name}=0 turns it off`);
    console.log(logGuard.on ? `orunmila intake: every session's logs are guarded: a change Orunmila did not make is recorded and put back (${dflt('ORUNMILA_LOG_GUARD', logGuard)})` : 'orunmila intake: the logs are not guarded (ORUNMILA_LOG_GUARD=0)');
    // R3-3 (R3-D8): three protections on by default, each with where its state came from.
    if (logGuard.on) console.log(guardUnrestored.on ? `orunmila intake: a log whose copy was changed too is still marked, though not put back (${dflt('ORUNMILA_GUARD_UNRESTORED', guardUnrestored)})` : 'orunmila intake: a log whose copy was changed too is not marked (ORUNMILA_GUARD_UNRESTORED=0)'); // SEC3b (LD415)
    console.log(lawsLock.on ? `orunmila intake: the laws lock is on: a project file cannot switch off or downgrade a law that blocks, nor switch off R1 or R7 in its rules file, and the project's .claude settings cannot switch the gate off (${dflt('ORUNMILA_LAWS_LOCK', lawsLock)})` : 'orunmila intake: the laws lock is off (ORUNMILA_LAWS_LOCK=0)'); // SEC5, SEC5c, Q15
    console.log(tripwireRuntime.on ? `orunmila intake: Orunmila's own runtime copy is on the outside tripwire, named at each closeout if it changed (${dflt('ORUNMILA_TRIPWIRE_RUNTIME', tripwireRuntime)})` : "orunmila intake: Orunmila's own runtime copy is not on the outside tripwire (ORUNMILA_TRIPWIRE_RUNTIME=0)"); // SEC4
    console.log(watchRows.on ? `orunmila intake: each session's log shows the Sentinel watching its folders: a row when a watch starts, a heartbeat each minute, a row when it stops; a session with none reads as unproven, never clean (${dflt('ORUNMILA_WATCH_ROWS', watchRows)})` : "orunmila intake: the Sentinel writes no watch rows (ORUNMILA_WATCH_ROWS=0): every session reads as unproven, never clean"); // W1
    const chosen = (sw, v, k) => (sw.from === 'environment' ? `${v}=${sw.on ? 1 : 0}` : sw.from === 'switch' ? `the switch in ${switchesFile(home)}` : `your choice: orunmila install --with-${k}`);
    console.log(`orunmila intake: folders outside the project the agent writes in are ${followOutside.on ? '' : 'not '}followed (${chosen(followOutside, 'ORUNMILA_FOLLOW_OUTSIDE', 'follow-outside')}); the agent's memory folder is ${watchMemory.on ? '' : 'not '}watched (${chosen(watchMemory, 'ORUNMILA_WATCH_MEMORY', 'watch-memory')})`); // W2
    console.log(peerBusy.on ? `orunmila intake: each session's log notes when a peer sharing its folder is working (${dflt('ORUNMILA_PEER_BUSY', peerBusy)})` : "orunmila intake: a peer's busy time is not noted (ORUNMILA_PEER_BUSY=0)");
    // DF1 (LD395): the two switches on by default for 1.0.0, each with where its state came from.
    console.log(vcsMarks.on ? `orunmila intake: a git or gh command's mark carries the git, pull-request and CI state its output shows (${dflt('ORUNMILA_VCS_MARKS', vcsMarks)})` : "orunmila intake: git, pull-request and CI state is not put on a command's mark (ORUNMILA_VCS_MARKS=0)");
    console.log(commandFacts.on ? `orunmila intake: command facts are on: each command's hosts and a sudo, a test run's counts, an install's packages, the outside tripwire and the transcript check (${dflt('ORUNMILA_COMMAND_FACTS', commandFacts)})` : 'orunmila intake: command facts are off (ORUNMILA_COMMAND_FACTS=0)');
    // PM2c2 (LD333): the daily update check, read at each tick so the switch takes effect without a restart; the update
    // runs as its own process (src/runtime/daily.js), never in the intake's. ORUNMILA_UPDATE_POLL_MS is for tests.
    const { updatesOn } = require('../src/opon/intake/switches');
    const daily = require('../src/runtime/daily');
    const upd = updatesOn(process.env, home);
    console.log(`orunmila intake: the daily update check is ${upd.on ? 'on' : 'off'} (${upd.from === 'environment' ? `ORUNMILA_UPDATES=${upd.on ? 1 : 0}` : upd.from === 'switch' ? `the switch in ${switchesFile(home)}` : 'turn it on with: orunmila install --with-updates'})`);
    setInterval(() => {
      try {
        if (updatesOn(process.env, home).on && daily.due(home)) daily.startUpdate(home);
      } catch (e) {
        console.error(`orunmila intake: the daily update check could not start (${e.code || e.message})`);
      }
    }, Number(process.env.ORUNMILA_UPDATE_POLL_MS) > 0 ? Number(process.env.ORUNMILA_UPDATE_POLL_MS) : 60 * 60 * 1000).unref();
    // W4a: SIGBREAK (Ctrl+Break) is the one more signal Windows lets a console process handle.
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
      process.on(sig, async () => {
        if (stopping) return;
        stopping = true;
        await server.stop(`stopped by ${sig}, which no one asked for through orunmila intake stop`, { signal: sig });
        fs.writeFileSync(lastStop, JSON.stringify({ signal: sig, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
        ranOut();
        process.exit(1);
      });
    }
    // PM2c3 (LD334): an intake run from the copy in Orunmila's home moves onto the version an update switched to, once
    // it holds no session (so no session's record sees its code change): a stop as asked, then a start through the
    // starter; under the launch agent, exit 75 and launchd starts it again (KeepAlive after a failed exit).
    const runtimeDir = path.join(home, 'runtime');
    let ownFolder = null;
    try {
      if (path.dirname(fs.realpathSync(path.join(__dirname, '..'))) === fs.realpathSync(runtimeDir)) ownFolder = path.basename(fs.realpathSync(path.join(__dirname, '..')));
    } catch {
      ownFolder = null; // no runtime in the home: this intake runs from another copy, and stays on it
    }
    if (ownFolder) {
      const pollMs = Number(process.env.ORUNMILA_UPDATE_POLL_MS) > 0 ? Number(process.env.ORUNMILA_UPDATE_POLL_MS) : 60 * 1000;
      setInterval(async () => {
        if (stopping) return;
        let cur;
        try {
          cur = fs.readFileSync(path.join(runtimeDir, 'current'), 'utf8').trim();
        } catch {
          return;
        }
        if (cur === ownFolder || !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(cur) || router.held().length) return;
        stopping = true;
        const to = cur.split('_')[0];
        console.log(`orunmila intake: moving onto ${to} (an update switched to it, and no session is held)`);
        await server.stop(`moving onto Orunmila ${to}: an update switched to it while no session was held`);
        ranOut(); // W4a: a planned move, not a kill
        if (process.env.XPC_SERVICE_NAME === require('../src/opon/intake/launch-agent').LABEL || process.env.ORUNMILA_KEPT === '1') process.exit(75); // launchd, or W2b's keeper, starts it again
        const out = fs.openSync(p.out, 'a', 0o600);
        require('child_process').spawn(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'bin/orunmila.js', 'intake', 'run'], { detached: true, stdio: ['ignore', out, out], env: process.env, windowsHide: true }).unref();
        process.exit(0);
      }, pollMs).unref();
    }
    return;
  }
  if (sub === 'keep') {
    // W2b (LD338): the intake kept running, as launchd's KeepAlive keeps the launch agent's: started (through the
    // starter when installed, so each start runs the current version), and started again after a failed exit (a crash,
    // a stop no one asked for, a move onto an update); a stop asked for (exit 0) ends it. Another intake already
    // running (exit 3): tried again every 10 s, as the launch agent's ThrottleInterval.
    for (;;) {
      const r = require('child_process').spawnSync(process.execPath, intakeArgv(home, 'run'), { stdio: 'inherit', env: { ...process.env, ORUNMILA_KEPT: '1' }, windowsHide: true });
      if (r.status === 0) {
        console.log('orunmila intake keep: the intake stopped as asked; keeping it ends');
        return;
      }
      const wait = r.status === 3 ? 10000 : 1000;
      console.log(`orunmila intake keep: the intake exited ${r.status === null ? `on ${r.signal}` : r.status}; starting it again in ${wait / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  if (sub === 'start') {
    const st = await statusOf(p.sock);
    if (st) {
      console.log(`orunmila intake: already running (pid ${st.pid}) on ${p.sock}`);
      return;
    }
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    const out = fs.openSync(p.out, 'a', 0o600);
    // PM2c3 (LD334): through the starter when `install` made one, so the intake is the starter's child and has a pid of
    // its own; none answered before this start, so the one that answers now is this one.
    const child = require('child_process').spawn(process.execPath, intakeArgv(home), { detached: true, stdio: ['ignore', out, out], env: process.env, windowsHide: true });
    child.unref();
    fs.closeSync(out);
    let seen = null;
    await waitFor(async () => (seen = await statusOf(p.sock, 300)) !== null);
    if (seen) {
      console.log(`orunmila intake: started (pid ${seen.pid}${seen.version ? `, Orunmila ${seen.version}` : ''}) on ${p.sock}`);
      return;
    }
    console.log(`orunmila intake: did not start within 5 s; its output is in ${p.out}`);
    process.exitCode = 1;
    return;
  }
  if (sub === 'status') {
    const st = await statusOf(p.sock);
    if (!st) {
      console.log(`orunmila intake: not running (nothing answers on ${p.sock})`);
      process.exitCode = 1;
      return;
    }
    const h = st.http;
    const web = h ? `; http 127.0.0.1:${h.port}${h.listening ? '' : ' (not listening: another process holds it)'}` : '; no HTTP';
    console.log(`orunmila intake: running (pid ${st.pid}) since ${st.started_at} on ${st.socket}${web}; ${st.held.length} session(s) held`);
    return;
  }
  if (sub === 'stop') {
    const st = await statusOf(p.sock);
    if (!st) {
      console.log(`orunmila intake: not running (nothing answers on ${p.sock})`);
      process.exitCode = 1;
      return;
    }
    // TE2 (LD283): ask over the socket, so the intake knows the stop was asked for. An intake from before TE2 does not
    // know the op; for it, after 2 s, the old way: SIGTERM.
    await new Promise((resolve) => {
      const c = require('net').createConnection(p.sock);
      c.on('error', resolve);
      c.on('close', resolve);
      // SEC1 (LD415): the intake's answer is read and dropped. Unread, the socket never reaches its end, `close` never
      // comes, and with no handle left this process ended here, silent, exit 0, before the intake had stopped (found on
      // 2026-12-01: `intake stop` printed nothing since TE2, and a stop that failed could not exit 1).
      c.resume();
      c.on('connect', () => c.end(JSON.stringify({ op: 'stop', reason: 'orunmila intake stop' }) + '\n'));
    });
    let gone = await waitFor(async () => !fs.existsSync(p.lock) && (await statusOf(p.sock, 300)) === null, 2000);
    if (!gone) {
      process.kill(st.pid, 'SIGTERM');
      gone = await waitFor(async () => !fs.existsSync(p.lock) && (await statusOf(p.sock, 300)) === null);
    }
    console.log(gone ? `orunmila intake: stopped (pid ${st.pid})` : `orunmila intake: pid ${st.pid} did not stop within 7 s`);
    // SEC1 (LD415): a stop over the socket is in the record of every session held at the stop, and the next start names it.
    const held = Array.isArray(st.held) ? st.held.length : 0;
    if (gone && held) console.log(`orunmila intake: ${held} ${held === 1 ? 'session was' : 'sessions were'} held: ${held === 1 ? 'its record now says' : 'each record now says'} the intake was stopped over its socket (what this command sends, and what any other process running as you can send), and the next start names it`);
    if (!gone) process.exitCode = 1;
    return;
  }
  if (sub === 'agent' && (process.env.ORUNMILA_AGENT_PLATFORM || process.platform) === 'win32') {
    // W2b (LD338): on Windows, a script in the user's Startup folder that runs `intake keep` hidden at each login.
    // ORUNMILA_AGENT_PLATFORM and ORUNMILA_STARTUP_DIR exist for tests: they never touch a real Startup folder.
    const { createStartup } = require('../src/opon/intake/startup-win');
    const dir = process.env.ORUNMILA_STARTUP_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    const s = createStartup({ platform: 'win32', dir });
    const act = args[2];
    if (act === 'install') {
      const r = s.install({ node: process.execPath, args: intakeArgv(home, 'keep'), env: process.env });
      console.log(`orunmila intake agent: installed ${r.file}; at each login it starts the intake, hidden, and keeps it running (remove with: orunmila intake agent uninstall)`);
    } else if (act === 'uninstall') {
      const r = s.uninstall();
      console.log(r.removed ? `orunmila intake agent: removed ${r.removed}` : `orunmila intake agent: none installed (${s.file} is absent)`);
    } else if (act === 'status') {
      const r = s.status();
      console.log(r.installed ? `orunmila intake agent: installed (${r.file}): the intake starts at each login` : `orunmila intake agent: not installed (${r.file} is absent)`);
      if (!r.installed) process.exitCode = 1;
    } else {
      console.log('Usage: orunmila intake agent install|uninstall|status');
      process.exitCode = 2;
    }
    return;
  }
  if (sub === 'agent') {
    // The per-user launch agent (slice LA, LD143). ORUNMILA_LAUNCH_AGENTS_DIR and
    // ORUNMILA_LAUNCHCTL exist for tests: they never touch the real launchd.
    const { createLaunchAgent } = require('../src/opon/intake/launch-agent');
    const launchctl = process.env.ORUNMILA_LAUNCHCTL || '/bin/launchctl';
    const agent = createLaunchAgent({
      uid: process.getuid ? process.getuid() : null,
      dir: process.env.ORUNMILA_LAUNCH_AGENTS_DIR || path.join(os.homedir(), 'Library', 'LaunchAgents'),
      run: (a) => require('child_process').spawnSync(launchctl, a, { encoding: 'utf8' }),
    });
    const act = args[2];
    let r;
    if (act === 'install') r = agent.install({ node: process.execPath, script: __filename, home, env: process.env, args: intakeArgv(home) }); // PM2c3 (LD334)
    else if (act === 'uninstall') r = agent.uninstall();
    else if (act === 'status') r = agent.status();
    else {
      console.log('Usage: orunmila intake agent install|uninstall|status');
      process.exitCode = 2;
      return;
    }
    if (!r.ok) {
      console.error(`orunmila intake agent: ${r.reason}`);
      process.exitCode = 1;
      return;
    }
    if (act === 'install') console.log(`orunmila intake agent: installed ${r.plist} and loaded it (${agent.service}); remove with: orunmila intake agent uninstall (launchctl bootout ${agent.service})`);
    else if (act === 'uninstall') console.log(r.removed ? `orunmila intake agent: booted out ${agent.service} and removed ${r.removed}` : `orunmila intake agent: none installed (${agent.plist} is absent); booted out ${agent.service} if it was loaded`);
    else {
      console.log(r.loaded ? `orunmila intake agent: loaded (${agent.service}), state ${r.state || 'unknown'}${r.pid ? `, pid ${r.pid}` : ''}` : `orunmila intake agent: not loaded (${agent.service})`);
      if (!r.loaded) process.exitCode = 1;
    }
    return;
  }
  console.log('Usage: orunmila intake run|start|status|stop|keep|agent');
  process.exitCode = 2;
}

/**
 * `orunmila replay <session-folder> [--out file] [--expect file]` (Phase 2
 * slice R1, LD152): the Ọpọ́n's output for a recorded raw log. With --expect,
 * compares it with an earlier output and names the first line that differs
 * (exit 1); exit 0 when they are the same. A log that does not verify is
 * refused (exit 1).
 */
function cmdReplay() {
  const { replayFolder } = require('../src/opon/replay');
  const dir = args[1] && !args[1].startsWith('--') ? args[1] : null;
  if (!dir) {
    console.error('Usage: orunmila replay <session-folder> [--out file] [--expect file]');
    process.exitCode = 2;
    return;
  }
  const r = replayFolder(dir);
  if (!r.ok) {
    console.log(r.words);
    process.exitCode = 1;
    return;
  }
  const expect = flag('expect', null);
  if (expect) {
    const want = fs.readFileSync(expect, 'utf8').split('\n');
    const got = r.text.split('\n');
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
      if (want[i] !== got[i]) {
        console.log(`replay differs from ${expect} at line ${i + 1}:\n  expected: ${want[i] === undefined ? '(no line)' : want[i]}\n  replayed: ${got[i] === undefined ? '(no line)' : got[i]}`);
        process.exitCode = 1;
        return;
      }
    }
    console.log(`replay matches ${expect} (${r.lines.length} lines)`);
    return;
  }
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, r.text);
    console.log(`Wrote ${out} (${r.words})`);
  } else process.stdout.write(r.text);
}

/**
 * `orunmila judge --session <id> [--rules <file>]` (Phase 6 slice BB6; brief v4 line 684): judge a session's sealed odù
 * log again and append to its verdict log (verdict.jsonl beside the other two): each verdict that changed supersedes
 * the old one, which is never edited. The rules are the header's (the rules file as it was at session start), or the
 * file named. Nothing else in the folder is written. Exit 0 judged, 1 refused (a session the intake still holds, TE1's
 * rest; a log that does not verify, a rules file that cannot be read), 2 usage.
 */
async function cmdJudge() {
  const { checkLog } = require('../src/verify/session');
  const { statusOf, intakePaths } = require('../src/opon/intake/server');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const { canonicalize } = require('../src/verify/canonical');
  const babalawo = require('../src/babalawo');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id && path.join(home, 'sessions', sessionFolderName(id));
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila judge --session <id> [--rules <file>]');
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila judge: ${words}`);
    process.exitCode = 1;
  };
  // TE1's rest (LD285): one writer per verdict log. While the intake holds the session it may write the verdict log at
  // a closeout, and with ORUNMILA_LOG_GUARD=1 it takes any other write for tampering and puts the log back.
  const st = await statusOf(intakePaths(home).sock, 1000);
  if (st && Array.isArray(st.held) && st.held.includes(id)) {
    return refuse(`not judged: the intake still holds session ${id} (it releases a session 30 minutes after its last payload), and only one process writes a session's verdict log; judge it after that`);
  }
  const raw = checkLog(dir, 'raw');
  if (!raw.ok) return refuse(`not judged: the raw log of ${id} is missing or does not verify (orunmila verify ${dir})`);
  const oduFile = path.join(dir, 'odu.jsonl');
  if (!fs.existsSync(oduFile)) return refuse(`not judged: session ${id} has no odù log (the intake writes one only with ORUNMILA_OPON_LIVE=1)`);
  const file = path.join(dir, 'verdict.jsonl');
  let prior = [];
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8');
    if (!verifyText(text).ok) return refuse(`not judged: the verdict log ${file} does not verify, and it is never edited`);
    prior = text.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  }
  const rulesPath = flag('rules', null);
  let rulesText;
  if (rulesPath) {
    try {
      rulesText = fs.readFileSync(rulesPath, 'utf8');
    } catch (e) {
      return refuse(`not judged: the rules file ${rulesPath} could not be read (${e.code || e.message})`);
    }
  }
  const oduText = fs.readFileSync(oduFile, 'utf8');
  const { testDiffsFromMarks, oduRecords } = require('../src/opon/ledger/beside');
  const diffs = testDiffsFromMarks({ odus: oduRecords(oduText), marks: raw.records.map((x) => x.rec), dir }); // MR2 (LD317): R27
  const r = babalawo.judge({ header: raw.records[0].rec, oduText, rulesText, prior, diffs });
  if (!r.ok) return refuse(r.words);
  if (r.added.length) fs.appendFileSync(file, r.added.map((x) => canonicalize(x) + '\n').join(''), { mode: 0o600 });
  const s = r.records.filter((x) => x.record === 'session_verdict').pop();
  console.log(`orunmila judge: judged ${id}: ${r.added.length} record(s) added to ${file}; the session's verdict: ${s.verdict} (${s.rules_source} rules, ${babalawo.name} ${babalawo.version})`);
}

/**
 * `orunmila trailer --session ID [--append FILE]` (MR4, LD318): the session's verdict as git trailers (src/render/trailer.js),
 * printed, or appended to a commit message file (a `commit-msg` hook passes it as $1). A convenience outside the evidence
 * path: it reads the session folder and writes only the file named. Exit 0 done, 1 no session here or its verdict log
 * does not verify, 2 usage.
 */
function cmdTrailer() {
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const { trailerLines, appendTrailers } = require('../src/render/trailer');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id ? path.join(home, 'sessions', sessionFolderName(id)) : null;
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila trailer --session ID [--append FILE]');
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila trailer: ${words}`);
    process.exitCode = 1;
  };
  if (!fs.existsSync(path.join(dir, 'raw.jsonl'))) return refuse(`session ${id} has no session log here (${dir})`);
  let footer;
  try {
    footer = JSON.parse(fs.readFileSync(path.join(dir, 'footer.json'), 'utf8'));
  } catch {
    footer = null; // not closed out yet
  }
  let sessionVerdict = null;
  const vFile = path.join(dir, 'verdict.jsonl');
  if (fs.existsSync(vFile)) {
    const text = fs.readFileSync(vFile, 'utf8');
    if (!verifyText(text).ok) return refuse(`the verdict log of ${id} does not verify (orunmila verify ${dir}), so no verdict is given`);
    sessionVerdict = text.split('\n').slice(0, -1).map((l) => JSON.parse(l)).filter((r) => r.record === 'session_verdict').pop() || null;
  }
  // R3d-1 (F1): the watch rows read as the report reads them, so the trailer never says clean where the report says unproven.
  const watch = sessionVerdict ? require('../src/render/session-facts').watchOf(dir) : null;
  const lines = trailerLines({ sessionId: id, footer, sessionVerdict, watch });
  const file = flag('append', null);
  if (!file) return void process.stdout.write(lines.join('\n') + '\n');
  fs.writeFileSync(file, appendTrailers(fs.readFileSync(file, 'utf8'), lines));
  console.log(`orunmila trailer: ${lines.length} trailers in ${file}`);
}

/**
 * `orunmila update` (PM2c1, LD332; LD268): the copy in Orunmila's home brought up to the registry's latest version
 * (src/runtime/update.js), switched to only while no session is held: none held by the running intake, or, with no
 * intake running, none it will resume (its held.json). The registry (SEC7, R3-1; switches.js registryFor): by hand,
 * ORUNMILA_REGISTRY, else the one `orunmila install --registry` named, else npm's own setting, else npm's public
 * registry; with --auto, the named one, else npm's public registry, the environment never read. It is sent the
 * package's name and nothing else. Exit 0 up to date, switched or waiting; 1
 * refused or failed (the update log has each failed self-check).
 */
async function cmdUpdate() {
  const { statusOf, intakePaths } = require('../src/opon/intake/server');
  const home = orunmilaHome();
  // PM2c2 (LD333): `--auto`, started by the daily check: only with the switch on, one at a time (runtime/update.lock,
  // taken over after 30 minutes), its answer in runtime/last-update; it prints nothing (no one reads a detached run).
  let lock = null;
  if (args.includes('--auto')) {
    if (!require('../src/opon/intake/switches').updatesOn(process.env, home).on) return;
    lock = path.join(home, 'runtime', 'update.lock');
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs < 30 * 60 * 1000) return; // another update runs
        fs.writeFileSync(lock, String(process.pid), { mode: 0o600 });
      } catch {
        return;
      }
    }
  }
  // SEC7 (R3-1, LD418): --auto reads only the user's switches file for its registry, never the environment, which a repo's
  // `.claude/settings.json` env block sets for every hook; by hand, ORUNMILA_REGISTRY, then the switch, then npm's setting.
  const reg = require('../src/opon/intake/switches').registryFor(process.env, home, { auto: Boolean(lock) });
  const registry = reg.url;
  const regWhy = { environment: 'ORUNMILA_REGISTRY', switch: 'your switches file, orunmila install --registry', npm: "npm's own registry setting", default: "npm's public registry" }[reg.from];
  const held = async () => {
    const st = await statusOf(intakePaths(home).sock, 1000);
    if (st) return Array.isArray(st.held) && st.held.length > 0;
    try {
      const h = JSON.parse(fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8'));
      return Array.isArray(h) && h.length > 0;
    } catch {
      return false; // no held list: nothing to resume
    }
  };
  if (lock) {
    try {
      const r = await require('../src/runtime/update').updateNow({ home, registry, held });
      const file = path.join(home, 'runtime', 'last-update');
      fs.writeFileSync(`${file}.${process.pid}.tmp`, `${new Date().toISOString()} ${r.status}: ${r.words} (asked ${registry}, ${regWhy}; the environment is not read for --auto)\n`, { mode: 0o600 });
      fs.renameSync(`${file}.${process.pid}.tmp`, file);
    } finally {
      fs.rmSync(lock, { force: true });
    }
    return;
  }
  console.log(`orunmila update: asking ${registry} (${regWhy}) for the latest orunmila (only the package's name is sent)`);
  const r = await require('../src/runtime/update').updateNow({ home, registry, held });
  console.log(`orunmila update: ${r.words}`);
  process.exitCode = r.status === 'refused' || r.status === 'failed' ? 1 : 0;
}

const COMMANDS = {
  install: cmdInstall,
  uninstall: cmdUninstall, // R3-7
  update: cmdUpdate,
  replay: cmdReplay,
  judge: cmdJudge,
  intake: cmdIntake,
  agents: cmdAgents,
  laws: cmdLaws,
  stats: cmdStats,
  status: cmdStatus,
  prune: cmdPrune,
  retention: cmdRetention,
  log: cmdLog,
  lenses: cmdLenses,
  report: cmdReport,
  html: cmdHtml,
  trail: cmdTrail,
  glove: cmdTrail, // alias: "the glove" is the user-facing name for the trail lens
  rescore: cmdRescore,
  archives: cmdArchives,
  json: cmdJson,
  feedback: cmdFeedback,
  'feedback-import': cmdFeedbackImport,
  demo: cmdDemo,
  watch: cmdWatch,
  'watch-fs': cmdWatchFs,
  'debug-transcript': cmdDebugTranscript,
  verify: cmdVerify,
  'leak-check': cmdLeakCheck,
  trailer: cmdTrailer,
};

// The installed version, one line, exit 0 (SECURITY.md asks a reporter to give it; OW2, LD151). `-v` and `version`
// too, as 0.2.4 on `main` reads them (issue 2).
// R3e-2 (CI on macOS, run 47121080354): neither ends with process.exit. On macOS a pipe takes stdout asynchronously, and
// process.exit drops what it has not taken: the help (8.5 KB) reached its reader without its last lines. The exit code is
// set, and the process ends once stdout has taken it all.
const HELP = cmd === '--help' || cmd === '-h' || cmd === 'help';
if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
  console.log(require('../package.json').version);
} else if (!cmd || HELP || !COMMANDS[cmd]) {
  // R3-8 (2026-12-02): asking for help is not an error. `--help`, `-h` and `help` print the usage and exit 0, as most
  // tools do; an unknown command prints it and exits 1.
  console.log(`orunmila - claim-vs-reality verification for AI coding agents

Usage: orunmila <command> [options]

THREE LENSES, installed separately (orunmila lenses — which do I have?):

  The Stain Map      records + reports. Never refuses. All supported agents.
  The Closeout Gate  refuses a turn whose claims its evidence doesn't support.
                     claude-code and cursor. 2 of its 6 laws block; the rest advise.
  The Babaláwo       judges each session's record at its closeout. Never refuses. Off until you turn it on.

Install
  orunmila install [--agent ID] [--global]        the Stain Map alone (default agent: claude-code)
  orunmila install --with-gate [--agent ID]       both lenses, for claude-code or cursor (--with-laws is the original spelling)
  orunmila install --gate-only                    add the Closeout Gate to an existing Stain Map install
  orunmila install --intake                       send every hook payload to the intake too (claude-code; start it first)
  orunmila install --with-judge | --without-judge  the Babaláwo on or off (from the intake's next start)
  orunmila install --with-updates | --without-updates  the daily update check on or off (a plain install turns it on; orunmila update by hand, always)
  orunmila install --registry URL | default      the registry the daily check asks (it never reads the environment's); default: npm's public one
  orunmila install --with-verify-runtime | --without-verify-runtime
                                                  each hook fingerprints Orunmila's runtime copy first, refusing a changed one (offered at install)
  orunmila install --with-watch-memory | --without-watch-memory
                                                  watch the agent's memory folder too (offered at install; off until you choose)
  orunmila install --with-follow-outside | --without-follow-outside
                                                  watch each folder outside the project the agent writes in (offered; off until you choose)
  orunmila uninstall [--agent ID] [--global]      take Orunmila's own hooks out of every agent's config here (or one agent's),
                                                  saying what it removed; every other hook and all recorded data kept
  orunmila lenses [--agent ID] [--global]         the three lenses side by side + which are installed right now
  orunmila agents                                 list supported agents and their config locations
  orunmila --version                              the installed version
  orunmila --help                                 this text (exit 0)

The Stain Map — read what happened
  orunmila trail [--session ID] [--out path] [--archive STAMP] [--no-redact-home]
                                                  THE REPORT: complete trail (the glove) + lineage + stains
  orunmila trail --json [--facts-only] [--session ID] [--out path]
                                                  machine-readable trail; --facts-only drops the inferred lineage layer
  orunmila trail --json --marks [--facts-only] [--session ID]
                                                  the same, from the intake's session log: both witnesses on every row
  orunmila report [--session ID] [--turn ID] [--archive STAMP]   terminal stain report (live, or a pinned snapshot)
  orunmila html [--session ID] [--out path] [--archive STAMP]    the old mismatch-only page (report --verdicts --html replaces it; removed no sooner than 2.0.0)
  orunmila json [--session ID] [--turn ID] [--include claim_text]   per-turn stain output (schema_version 1.0)
  orunmila json --session ID --side-by-side       the same beside the odù log's (ORUNMILA_FEEDBACK_FROM_ODU=1: the odù log's alone)
  orunmila demo [--out path]                      sample report from a scripted session — no setup, for a first look
  orunmila watch [--root dir]                     live-tail new turn reports + run the filesystem sentinel; keep it running
                                                  in the project folder: its watch rows are what let a session read Clean
                                                  (ORUNMILA_WATCH_ROWS=0 writes none)
  orunmila watch-fs [--root dir]                  run ONLY the filesystem sentinel (independent disk observer), with its rows

The Closeout Gate — read and tune what it enforces
  orunmila laws [--root dir]                      the laws in force + which layer each came from (4 = canon, 5 = yours)
  orunmila laws --check [--session ID] [--json]   replay those laws over a captured session, read-only
  orunmila laws --init                            scaffold your own laws file so you can retune or add to them
                                                  ORUNMILA_LAWS=off, in your own shell, disables the gate for one session

Both lenses
  orunmila status [--agent ID]                    which lenses are live, event log location, size, counts, and each
                                                  variable the hooks' starter did not use from a project's .claude settings
  orunmila stats                                  cross-agent reliability scores, phantom rates, comparisons
  orunmila prune [--keep N]                       cap the log to the N most-recent sessions (explicit, never automatic)
  orunmila retention --keep-days N [--yes]        remove session logs older than N days, each whole and recorded first
  orunmila log redact                             scrub known secret formats from everything already stored
  orunmila log delete [--yes]                     delete stored session data (lists it first; --yes to delete)
  orunmila leak-check [--root dir] [--path p]     search stored data and report files for this project's .env
                                                  values (names printed, never values; exit 1 if any found)
  orunmila rescore [--dry-run]                    re-reconcile every persisted report (originals archived, never deleted)
  orunmila archives                               list archived rescore snapshots, readable with --archive <stamp>
  orunmila feedback [--session ID] [--include claim_text]   write sanitized accuracy cases to a local drop folder
  orunmila feedback-import [--dir path] [--force]  copy those cases into test/cases/precision/
  orunmila debug-transcript <path>                inspect why transcript parsing isn't matching your install
  orunmila verify <session-folder> [--json]       check a session log folder's hash chains, records and kept files
                                                  (the per-session logs the intake writes, in ~/.orunmila/sessions/)
  orunmila verify --updates                       check the update log (~/.orunmila/updates.jsonl): each update, chained
  orunmila update                                 bring the copy in ~/.orunmila up to npm's latest; switched only while
                                                  no session is held (the one network call: the package's name is sent);
                                                  a version not published by Orunmila's publisher (its npm provenance
                                                  names a GitHub Actions run of RevSheggs/orunmila) is refused undownloaded
  orunmila intake run|start|status|stop|keep      the intake server, one per machine (install --intake sends to it);
                                                  keep runs it and starts it again after a crash
  orunmila intake agent install|uninstall|status  keep the intake running at login: a launch agent on macOS, a script
                                                  in the Startup folder on Windows (it runs orunmila intake keep)
  orunmila replay <session-folder> [--expect file]  the Opon's settled groups for a session log, replayed (Phase 2)
  orunmila judge --session ID [--rules file]      judge a session's odù log again; new verdicts supersede, old ones stay
  orunmila report --verdicts --session ID [--html FILE] [--json] [--no-redact-home]
                                                  the session report: top line (Unproven when the log does not show the
                                                  Sentinel watching), the share of the agent's edits inside the watched
                                                  folders both witnesses recorded, each finding naming both witnesses
  orunmila trailer --session ID [--append FILE]   the session's verdict as git trailers for a commit message
                                                  (a convenience, not evidence: orunmila verify proves the record)

Docs: docs/START.md (new to Orunmila) · README.md (the way in) · docs/GUIDE.md (every command, law, switch and limit) · known issues with status: review/ISSUES.md
`);
  process.exitCode = cmd && !HELP ? 1 : 0;
} else COMMANDS[cmd]();
