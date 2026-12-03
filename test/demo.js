// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/demo.js
 *
 * Locks in the visual demo (`orunmila demo`). The demo is only useful if it
 * keeps exercising every stain category and every trail channel — that's the
 * whole point of it as a preview. These tests assert the scripted session still
 * produces each finding through the REAL reconcile + trail pipeline (not a
 * mock), and that the demo CLI writes a self-contained HTML file without ever
 * touching the developer's real ~/.orunmila.
 */

const { it, runAll, assert, fs, os, path, tmpHome, rmrf, run } = require('./helpers');

it('seedDemoSession exercises every stain category through the real reconciler', () => {
  const home = tmpHome();
  // Require AFTER ORUNMILA_HOME is set so the eventlog writes into the temp dir.
  const { seedDemoSession } = require('../src/demo/seed');
  const { listSessionReports } = require('../src/reconcile');
  const sessionId = seedDemoSession();
  const reports = listSessionReports(sessionId);
  assert.strictEqual(reports.length, 3, 'three turns reconciled');

  // Aggregate the per-turn summaries so we assert on the whole session.
  const total = reports.reduce((acc, r) => {
    for (const [k, v] of Object.entries(r.summary)) acc[k] = (acc[k] || 0) + v;
    return acc;
  }, {});

  assert.ok(total.verified >= 1, 'a verified claim');
  assert.ok(total.phantom >= 1, 'a phantom claim');
  assert.ok(total.phantom_verification >= 1, 'a phantom verification');
  assert.ok(total.silently_dropped >= 1, 'a silently dropped subtask');
  assert.ok(total.undisclosed_changes >= 1, 'an undisclosed change');
  assert.ok(total.untracked_writes >= 1, 'an untracked (sentinel) write');
  rmrf(home);
});

it('DM1 (F36): the demo shows one of every claim outcome, partial and unverifiable too, each agent edit seen by both witnesses, dated after Orunmila existed', () => {
  const home = tmpHome();
  const { seedDemoSession } = require('../src/demo/seed');
  const { listSessionReports } = require('../src/reconcile');
  const sessionId = seedDemoSession();
  const total = listSessionReports(sessionId).reduce((acc, r) => {
    for (const [k, v] of Object.entries(r.summary)) acc[k] = (acc[k] || 0) + v;
    return acc;
  }, {});
  for (const k of ['verified', 'partial', 'phantom', 'phantom_verification', 'unverifiable', 'silently_dropped', 'undisclosed_changes', 'untracked_writes']) assert.ok(total[k] >= 1, `${k}: ${JSON.stringify(total)}`);
  const ev = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const hookWrites = ev.filter((e) => e.type === 'file_write' && e.source === 'hook').map((e) => e.path);
  const diskWrites = new Set(ev.filter((e) => e.type === 'file_write' && e.source === 'fs-sentinel').map((e) => e.path));
  assert.deepStrictEqual(hookWrites.filter((p) => !diskWrites.has(p)), [], 'every agent edit has its Sentinel row');
  assert.ok(ev.every((e) => e.ts >= '2026-11-01'), 'no event dated before Orunmila existed');
  rmrf(home);
});

it('seedDemoSession produces every trail channel + a sub-agent + lineage', () => {
  const home = tmpHome();
  const { seedDemoSession } = require('../src/demo/seed');
  const { trailForSession } = require('../src/trail');
  const sessionId = seedDemoSession();
  const trail = trailForSession(sessionId);

  const channels = new Set(trail.artifacts.flatMap((a) => a.channels));
  for (const ch of ['read', 'write', 'command', 'network', 'disk']) {
    assert.ok(channels.has(ch), `trail has a ${ch} channel`);
  }

  // A network artifact keyed by host, a sub-agent attribution, and at least one
  // inferred lineage edge (read -> write within a turn).
  assert.ok(trail.artifacts.some((a) => a.key === 'nodejs.org'), 'network host artifact');
  const subAgents = new Set(trail.artifacts.flatMap((a) => a.sub_agents));
  assert.ok(subAgents.has('Explore'), 'a sub-agent (Explore) touch is attributed');
  const edges = trail.turns.flatMap((t) => t.edges || []);
  assert.ok(edges.some((e) => e.to === 'src/server.js' && e.inferred), 'an inferred lineage edge into server.js');
  rmrf(home);
});

it('the demo command writes a self-contained HTML report and cleans up its temp log', () => {
  const home = tmpHome(); // the demo must NOT write here — it isolates its own log
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  const out = path.join(outDir, 'demo.html');
  const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
  assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
  assert.ok(fs.existsSync(out), 'demo HTML written');
  const html = fs.readFileSync(out, 'utf8');
  assert.ok(html.includes('<!DOCTYPE html') || html.includes('<html'), 'is an HTML document');
  assert.ok(/untracked/i.test(html), 'untracked stain visible');
  assert.ok(/nodejs\.org/.test(html), 'network host visible');
  assert.ok(/Explore/.test(html), 'sub-agent visible');
  assert.ok(/\(inferred\)/.test(html), 'lineage labelled inferred');

  // The demo isolates its event log in its own temp dir; the real home it was
  // handed must stay empty (no events.jsonl leaked into it).
  assert.ok(!fs.existsSync(path.join(home, 'events.jsonl')), 'demo did not pollute the given home');
  rmrf(home);
  rmrf(outDir);
});

it('R3-11: the demo page shows what the intake\'s record gives a real session: the joint figure first, the Watcher line, a folder skipped by design and one outside the project, as context', () => {
  const home = tmpHome();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  const out = path.join(outDir, 'demo.html');
  try {
    const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
    const text = fs.readFileSync(out, 'utf8').replace(/<[^>]*>/g, ' ');
    const at = (s) => text.indexOf(s);
    assert.ok(at('Seen by both witnesses: 4 of 4 agent edits inside the watched folders (100%).') > 0, 'the joint figure');
    assert.ok(at('Watcher: proven on') > 0, 'the Watcher line, from the watch rows');
    assert.ok(at('Skipped by design') > 0 && text.includes('node_modules/left-pad/index.js'), 'a folder skipped by design, with the edit there');
    assert.ok(at('Outside the project the agent wrote in 1 folder: /home/you/notes') > 0, 'a folder outside the project, named');
    assert.ok(at('No agent action explains this change: src/cache.bin') > 0, 'the untracked write named in the figure too');
    for (const later of ['Outside the folders the Sentinel watches', 'Outside the project the agent wrote in', 'Skipped by design', 'Watcher:']) {
      assert.ok(at(later) > at('Seen by both witnesses'), `the joint figure comes before "${later}"`);
    }
    assert.ok(!fs.existsSync(path.join(home, 'sessions')), 'the demo\'s record stays in its own temporary home');
  } finally {
    rmrf(home);
    rmrf(outDir);
  }
});

runAll('demo');
