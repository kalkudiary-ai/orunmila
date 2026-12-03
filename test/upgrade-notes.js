// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/upgrade-notes.js — EU3 (Phase 7; brief v4 lines 747, 751): a kept command a later version replaces says what
 * replaces it and when, and the changelog's upgrade notes say what changes, what to do and what still works, naming
 * every command existing users may depend on (review/phase0-rerun.md, "Commands and formats", S4.9: 19 commands and
 * one alias). A throwaway ORUNMILA_HOME; nothing recorded is read.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { spawnSync } = require('child_process');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');
const S49 = ['install', 'agents', 'lenses', 'status', 'trail', 'glove', 'report', 'html', 'json', 'feedback', 'feedback-import', 'laws', 'stats', 'prune', 'rescore', 'archives', 'demo', 'watch', 'watch-fs', 'debug-transcript'];
const cli = (args) => {
  const home = tmpDir();
  try {
    return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: home, env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' } });
  } finally {
    rmrf(home);
  }
};

it('EU3: orunmila html names what replaces it and when: report --verdicts --html, and no sooner than 2.0.0', () => {
  const out = cli(['html']).stdout;
  assert.ok(out.includes('orunmila report --verdicts --session ID --html FILE'), out);
  assert.ok(out.includes('no sooner than 2.0.0'), out);
});

it('EU3: orunmila prune names what replaces it for the intake\'s logs (retention) and says it stays for the old event log', () => {
  const out = cli(['prune']).stdout;
  assert.ok(out.includes('`orunmila retention`') && out.includes('~/.orunmila/events.jsonl'), out);
});

it("EU3: the changelog has a section for the version package.json names, and the release it belongs to (x.y.0) has upgrade notes (what changes, what to do, what still works) naming every S4.9 command", () => {
  // Read from [Unreleased] until 1.0.0 was dated (LD395); the notes ship with the version the package says it is. A
  // patch (1.0.1, O, 2026-11-30) changes no command, so its users read the notes of the x.y.0 release it patches. Each
  // x.y.0 has its own notes, from the line before it (1.0.0: "Upgrading from 0.2.x"; 1.1.0, O, 2026-12-04: "Upgrading
  // from 1.0.x", where what reads differently is named, as the changelog's opening promises).
  const text = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const version = require('../package.json').version;
  assert.ok(text.includes(`## [${version}]`), `the changelog has a ## [${version}] section`);
  const head = `## [${version.split('.').slice(0, 2).join('.')}.0]`;
  assert.ok(text.includes(head), `the changelog has a ${head} section`);
  const unreleased = text.slice(text.indexOf(head), text.indexOf('\n## [', text.indexOf(head) + 5));
  const notes = unreleased.slice(unreleased.indexOf('### Upgrading from '));
  assert.ok(unreleased.includes('### Upgrading from '), `the ${head} section has its "### Upgrading from" notes`);
  for (const part of ['**What changes**', '**What to do**', '**What still works**']) assert.ok(notes.includes(part), part);
  // Only the "What still works" part itself, up to the next heading: a command named again further down the section
  // (watch-fs, in 1.1.0's own entries) must not stand in for one left out of the list (the cold verify's C4).
  const fromStill = notes.slice(notes.indexOf('**What still works**'));
  const still = fromStill.slice(0, fromStill.indexOf('\n### ') >= 0 ? fromStill.indexOf('\n### ') : fromStill.length);
  const missing = S49.filter((c) => !still.includes('`' + c + '`'));
  assert.deepStrictEqual(missing, [], 'every command users may depend on is named');
});

runAll('upgrade-notes');
