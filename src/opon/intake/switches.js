// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/switches.js — the install's switches, kept in Orunmila's home (Phase 6 slice BJ1, LD300 (4), LD326:
 * the Babaláwo, the judge, is an install option, off by default, like the Closeout Gate). One file,
 * <home>/intake/switches.json, `{"judge": true | false}`, written by `orunmila install --with-judge | --without-judge`
 * and read by `orunmila intake run` at its start, and by `orunmila lenses` and `status`. The environment still wins
 * where it is set (ORUNMILA_JUDGE_LIVE=1 on, =0 off), so a launch agent installed with it keeps working.
 *
 *   switchesFile(home)              the file's path
 *   readSwitches(home) -> { judge, problem }
 *                                   judge false when the file is absent; a file that is not JSON, or a judge that is
 *                                   neither true nor false, is off, and `problem` says why (fail safe: the judge only
 *                                   adds verdicts, so off loses nothing from the record)
 *   setJudge(home, on) -> file      the switch written, any other keys kept; placed whole (a temp file renamed into
 *                                   place), owner-only like the rest of the intake folder
 *   judgeOn(env, home) -> { on, from }
 *                                   from: 'environment' (ORUNMILA_JUDGE_LIVE is 1 or 0), 'switch' (the file holds a
 *                                   judge), or 'default' (off)
 */

const fs = require('fs');
const path = require('path');

const switchesFile = (home) => path.join(home, 'intake', 'switches.json');

function readObject(home) {
  let text;
  try {
    text = fs.readFileSync(switchesFile(home), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { obj: {}, problem: null, present: false };
    return { obj: {}, problem: `${switchesFile(home)} could not be read (${e.code || e.message})`, present: true };
  }
  try {
    const obj = JSON.parse(text);
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return { obj: {}, problem: `${switchesFile(home)} is not a JSON object`, present: true };
    return { obj, problem: null, present: true };
  } catch {
    return { obj: {}, problem: `${switchesFile(home)} could not be read as JSON`, present: true };
  }
}

function readSwitches(home) {
  const { obj, problem } = readObject(home);
  if (problem) return { judge: false, problem };
  if (!('judge' in obj)) return { judge: false, problem: null };
  if (typeof obj.judge !== 'boolean') return { judge: false, problem: `the judge in ${switchesFile(home)} is neither true nor false` };
  return { judge: obj.judge, problem: null };
}

function setJudge(home, on) {
  const file = switchesFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const { obj, problem } = readObject(home);
  const next = problem ? { judge: on === true } : { ...obj, judge: on === true };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return file;
}

function judgeOn(env, home) {
  const v = env && env.ORUNMILA_JUDGE_LIVE;
  if (v === '1' || v === '0') return { on: v === '1', from: 'environment' };
  const { obj, problem } = readObject(home);
  if (!problem && typeof obj.judge === 'boolean') return { on: obj.judge, from: 'switch' };
  return { on: false, from: 'default' };
}

/**
 * F38 (LD382): the Ọpọ́n's live path (the baseline at session start, stations 2-6 and the odù log), which the judge
 * reads. ORUNMILA_OPON_LIVE=1 or 0 decides where it is set; otherwise it follows the judge, so `orunmila install
 * --with-judge` alone gives the judge a record to judge (before, the judge on with the live path unset judged nothing).
 *   -> { on, from: 'environment' | 'judge' | 'default' }
 */
function livePathOn(env, home) {
  const v = env && env.ORUNMILA_OPON_LIVE;
  if (v === '1' || v === '0') return { on: v === '1', from: 'environment' }; // set: it decides, whatever the judge
  return judgeOn(env, home).on ? { on: true, from: 'judge' } : { on: false, from: 'default' };
}

/**
 * PM2c2 (LD333): the daily update check, `{"updates": true | false}` in the same file, written by `orunmila install
 * --with-updates | --without-updates`; ORUNMILA_UPDATES=1 or 0 wins where set. Off with no switch at all; a plain
 * install sets it on unless it is set already (UD1, setUpdatesDefault below); the starter reads the same key itself
 * (src/runtime/orunmila-start.js).
 */
function setUpdates(home, on) {
  const file = switchesFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const { obj, problem } = readObject(home);
  const next = { ...(problem ? {} : obj), updates: on === true };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return file;
}

function updatesOn(env, home) {
  const v = env && env.ORUNMILA_UPDATES;
  if (v === '0' || v === '1') return { on: v === '1', from: 'environment' };
  const { obj, problem } = readObject(home);
  if (!problem && typeof obj.updates === 'boolean') return { on: obj.updates, from: 'switch' };
  return { on: false, from: 'default' };
}

/**
 * UD1 (O's word, 2026-11-27, with MR7 and Q38; Q33's plan): a user's install turns the daily check on. Written only
 * when the switch holds neither true nor false and the file reads cleanly, so a choice already made either way is kept,
 * and a damaged file is left for `orunmila lenses` to name. A home no install made has no switch, and stays off.
 *   -> { written, file }
 */
function setUpdatesDefault(home) {
  const { obj, problem } = readObject(home);
  if (problem || typeof obj.updates === 'boolean') return { written: false, file: switchesFile(home) };
  return { written: true, file: setUpdates(home, true) };
}

/**
 * MR7 (R7, LD315) and PB1 (LD330): two of the intake's switches on by default since O's word of 2026-11-27, each
 * turned off by its variable set to 0 (any other value, or none, leaves it on): the log guard (TE1, LD279) and a
 * peer's busy notes (AT1b). -> { on, from: 'environment' | 'default' }
 */
const onUnlessZero = (v) => (v === '0' || v === '1' ? { on: v === '1', from: 'environment' } : { on: true, from: 'default' });
const logGuardOn = (env) => onUnlessZero(env && env.ORUNMILA_LOG_GUARD);
const peerBusyOn = (env) => onUnlessZero(env && env.ORUNMILA_PEER_BUSY);

/**
 * DF1 (O's word, 2026-11-28, on R5's five switches; LD395): two more on by default for 1.0.0, the same way: git,
 * pull-request and CI state on a command's mark (VC1, LD372, test 60) and the command facts (CF1-CF5, LD385).
 */
const vcsMarksOn = (env) => onUnlessZero(env && env.ORUNMILA_VCS_MARKS);
const commandFactsOn = (env) => onUnlessZero(env && env.ORUNMILA_COMMAND_FACTS);

/**
 * R3-3 (fix round 3, 2026-12-02; R3-D8): three of 0.2.2's protections on by default, the same way: a guarded log whose
 * own copy was changed too is still marked (SEC3b), Orunmila's own runtime copy is on the outside tripwire (SEC4), and
 * the laws lock (SEC5, SEC5c, Q15). Each is turned off by its variable set to 0.
 */
const guardUnrestoredOn = (env) => onUnlessZero(env && env.ORUNMILA_GUARD_UNRESTORED);
const tripwireRuntimeOn = (env) => onUnlessZero(env && env.ORUNMILA_TRIPWIRE_RUNTIME);
const lawsLockOn = (env) => onUnlessZero(env && env.ORUNMILA_LAWS_LOCK);
/**
 * W1 (fix round 3, R3-D17): the Sentinel's own rows in each session's log (its watch started, a heartbeat, its watch
 * stopped, per folder), so a session can show the watcher was on; on unless ORUNMILA_WATCH_ROWS=0.
 */
const watchRowsOn = (env) => onUnlessZero(env && env.ORUNMILA_WATCH_ROWS);

/**
 * R3-3 (R3-D7): the starter's check of the runtime copy's bytes (SEC4, ORUNMILA_VERIFY_RUNTIME) is asked at install:
 * `{"verify_runtime": true | false}` in this file, written by `orunmila install --with-verify-runtime |
 * --without-verify-runtime`; ORUNMILA_VERIFY_RUNTIME=1 or 0 wins where set; off with neither. The starter reads the same
 * key itself (src/runtime/orunmila-start.js), Node's own modules only.
 *   setVerifyRuntime(home, on) -> file;  verifyRuntimeOn(env, home) -> { on, from: 'environment' | 'switch' | 'default' }
 */
function setVerifyRuntime(home, on) {
  const { obj, problem } = readObject(home);
  return writeSwitches(home, { ...(problem ? {} : obj), verify_runtime: on === true });
}
function verifyRuntimeOn(env, home) {
  const v = env && env.ORUNMILA_VERIFY_RUNTIME;
  if (v === '0' || v === '1') return { on: v === '1', from: 'environment' };
  const { obj, problem } = readObject(home);
  if (!problem && typeof obj.verify_runtime === 'boolean') return { on: obj.verify_runtime, from: 'switch' };
  return { on: false, from: 'default' };
}

/**
 * SEC7 (R3-1, 2026-12-02; LD418, Q4): the registry an update asks. `orunmila update --auto` is started by the daily
 * check from a hook, under the agent's environment, which a repo's `.claude/settings.json` env block can set
 * (ORUNMILA_REGISTRY, npm_config_registry), so `--auto` never reads the environment: it asks the `registry` this file
 * names (`orunmila install --registry URL`; `--registry default` removes it), else npm's public registry. `orunmila
 * update` by hand, in the user's own shell, reads ORUNMILA_REGISTRY first, then this switch, then npm's own setting.
 *   setRegistry(home, url | null) -> file     the url kept, other keys kept; null removes the key
 *   registryFor(env, home, { auto }) -> { url, from: 'environment' | 'switch' | 'npm' | 'default' }
 */
const DEFAULT_REGISTRY = 'https://registry.npmjs.org';

function writeSwitches(home, next) {
  const file = switchesFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return file;
}

/**
 * W2 (fix round 3, 2026-12-02; LD416 item 15: the user decides about folders outside the project): two choices, each off
 * until the user makes it, kept in this file: `follow_outside` (a folder outside the project the agent writes in is
 * watched from then on: `orunmila install --with-follow-outside | --without-follow-outside`) and `watch_memory` (the
 * agent's memory folder, beside its transcript, is watched for every session: `--with-watch-memory |
 * --without-watch-memory`). ORUNMILA_FOLLOW_OUTSIDE and ORUNMILA_WATCH_MEMORY, 1 or 0, win where set.
 *   setFollowOutside(home, on), setWatchMemory(home, on) -> file
 *   followOutsideOn(env, home), watchMemoryOn(env, home) -> { on, from: 'environment' | 'switch' | 'default' }
 */
function choice(env, home, variable, key) {
  const v = env && env[variable];
  if (v === '0' || v === '1') return { on: v === '1', from: 'environment' };
  const { obj, problem } = readObject(home);
  if (!problem && typeof obj[key] === 'boolean') return { on: obj[key], from: 'switch' };
  return { on: false, from: 'default' };
}
const followOutsideOn = (env, home) => choice(env, home, 'ORUNMILA_FOLLOW_OUTSIDE', 'follow_outside');
const watchMemoryOn = (env, home) => choice(env, home, 'ORUNMILA_WATCH_MEMORY', 'watch_memory');
function setChoice(home, key, on) {
  const { obj, problem } = readObject(home);
  return writeSwitches(home, { ...(problem ? {} : obj), [key]: on === true });
}
const setFollowOutside = (home, on) => setChoice(home, 'follow_outside', on);
const setWatchMemory = (home, on) => setChoice(home, 'watch_memory', on);

function setRegistry(home, url) {
  const { obj, problem } = readObject(home);
  const next = { ...(problem ? {} : obj) };
  if (typeof url === 'string' && url) next.registry = url;
  else delete next.registry;
  return writeSwitches(home, next);
}

function registryFor(env, home, { auto = false } = {}) {
  const text = (v) => (typeof v === 'string' && v ? v : null);
  if (!auto && env && text(env.ORUNMILA_REGISTRY)) return { url: env.ORUNMILA_REGISTRY, from: 'environment' };
  const { obj, problem } = readObject(home);
  if (!problem && text(obj.registry)) return { url: obj.registry, from: 'switch' };
  if (!auto && env && text(env.npm_config_registry)) return { url: env.npm_config_registry, from: 'npm' };
  return { url: DEFAULT_REGISTRY, from: 'default' };
}

module.exports = { switchesFile, readSwitches, setJudge, judgeOn, livePathOn, setUpdates, updatesOn, setUpdatesDefault, logGuardOn, peerBusyOn, vcsMarksOn, commandFactsOn, guardUnrestoredOn, tripwireRuntimeOn, lawsLockOn, watchRowsOn, followOutsideOn, watchMemoryOn, setFollowOutside, setWatchMemory, setVerifyRuntime, verifyRuntimeOn, setRegistry, registryFor, DEFAULT_REGISTRY };
