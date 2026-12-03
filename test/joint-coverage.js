// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/joint-coverage.js — R3-6 (fix round 3, 2026-12-02; O's order rule, LD423, standing): every surface that states
 * coverage leads with the joint figure: of the agent's edits inside the folders the Sentinel watched, the share both
 * witnesses (the Glove and the Sentinel) recorded. The share outside the watched folders depends on the folders the user
 * chose, so it never comes first; the odù's strict attribution is a breakdown after it; a change no agent action explains
 * is listed by name. An edit inside at a time no watch row shows the Sentinel watching is unproven, never a miss (W1, W4).
 * Made-up odù records; no session data.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { witnessGap, buildReport, renderText, renderHtml, renderJson } = require('../src/babalawo/report');

const odu = (p, glove, sentinel, extra = {}) => ({
  record: 'odu',
  odu_id: `o_${p}`,
  state: 'sealed',
  action: 'modified',
  target: { kind: 'file', path: p },
  witness_status: { glove: { status: glove }, sentinel: typeof sentinel === 'string' ? { status: sentinel } : sentinel },
  ...extra,
});
const ODUS = [
  odu('src/a.js', 'saw', 'saw'),
  odu('src/b.js', 'saw', 'saw'),
  odu('src/c.js', 'saw', 'saw_nothing'),
  odu('src/d.js', 'saw', 'down'),
  odu('src/e.js', 'saw', 'saw_nothing'),
  odu('/made/up/notes/x.md', 'saw', { status: 'out_of_scope', scope: 'outside_root' }),
  odu('/made/up/notes/y.md', 'saw', { status: 'out_of_scope', scope: 'outside_root' }),
  odu('node_modules/z/index.js', 'saw', { status: 'out_of_scope', scope: 'excluded' }),
  odu('build/out.js', 'saw_nothing', 'saw', { attribution: 'explained', cause: { kind: 'agent_command', ref: 'c1' } }),
  odu('src/mystery.js', 'saw_nothing', 'saw'),
  odu('src/undone.js', 'saw', 'saw', { net_change: { changed: false } }),
];
const WATCH = { proven: false, why: 'edits_outside_watch', unproven_edits: ['src/e.js'] };

it('R3-6: the witness gap leads with the joint figure inside the watched folders; outside and skipped come after it, as context; unexplained changes are named', () => {
  const g = witnessGap(ODUS, { watch: WATCH });
  assert.deepStrictEqual(g.joint, { inside: 5, both: 3, percent: 60, missed: ['src/c.js'], down: ['src/d.js'], unproven: ['src/e.js'], outside: 2, skipped: 1, other_scope: 0, unexplained: ['src/mystery.js'] });
  assert.ok(g.sentence.startsWith('Seen by both witnesses: 3 of 5 agent edits inside the watched folders (60%).'), g.sentence);
  const at = (s) => g.sentence.indexOf(s);
  for (const s of ['while it was watching: src/c.js', 'down for 1: src/d.js', 'Unproven, not counted', "By the odù's attribution", 'Outside the folders the Sentinel watches', 'skips by design', 'No agent action explains this change: src/mystery.js']) assert.ok(at(s) > 0, `${s}: ${g.sentence}`);
  assert.ok(at('Outside the folders the Sentinel watches') > at('Seen by both witnesses'), 'outside never first');
  assert.ok(at("By the odù's attribution") > at('Seen by both witnesses'), 'the attribution is a breakdown, after');
  assert.ok(!g.sentence.includes('src/undone.js'), 'a change undone is no change');
  assert.strictEqual(g.changes, 10, 'the old counts stay for the JSON');
});

it('R3-6: with no watch row at all, an inside edit the Sentinel did not record is unproven, not a miss; one it recorded still counts for both; no inside edit says so, never 0%', () => {
  const g = witnessGap(ODUS, { watch: { proven: false, why: 'no_rows', unproven_edits: [] } });
  assert.deepStrictEqual([g.joint.inside, g.joint.both, g.joint.percent, g.joint.unproven.length], [3, 3, 100, 3]);
  const none = witnessGap([ODUS[5]], { watch: WATCH });
  assert.strictEqual(none.joint.percent, null);
  assert.ok(none.sentence.startsWith('Seen by both witnesses: no agent edit fell inside the watched folders'), none.sentence);
  assert.ok(none.sentence.includes('Outside the folders the Sentinel watches'), none.sentence);
  const floor = witnessGap([odu('a', 'saw', 'saw'), odu('b', 'saw', 'saw'), odu('c', 'saw', 'saw_nothing')], {});
  assert.strictEqual(floor.joint.percent, 66.6, 'rounded down, never up');
});

it('R3-6: the report states it second in text, HTML and JSON, from the watch rows the report already reads', () => {
  const header = { session_id: 's', project_root: '/made/up/project', config: { exclusions: [] } };
  const rep = buildReport({ header, marks: [], odus: ODUS, verdicts: [] });
  const text = renderText(rep).split('\n');
  assert.ok(text[1].startsWith('Seen by both witnesses: '), text[1]);
  assert.ok(text[1].includes('Unproven, not counted'), 'no rows: what the Sentinel did not record inside is unproven');
  assert.ok(renderHtml(rep).includes('<p class="gap">Seen by both witnesses: '), 'HTML');
  const json = JSON.parse(renderJson(rep));
  assert.strictEqual(json.witnesses.joint.both, 3);
  // Cold check C3: in JSON too the joint figure comes first; the old counts (glove_only_outside among them) follow.
  assert.deepStrictEqual(Object.keys(json.witnesses).slice(0, 2), ['joint', 'sentence'], Object.keys(json.witnesses).join(','));
});

it('R3-6: the trail page and the dashboard read it through session-facts, with the session\'s watch rows', () => {
  const { sessionFacts } = require('../src/render/session-facts');
  const { makeLog, M } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const home = tmpDir();
  try {
    fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
    const s = makeLog(path.join(home, 'sessions'), {});
    s.append(M.prompted(0));
    s.append(M.started(100, 'e1', { kind: 'file', path: 'src/a.js' }));
    s.append(M.edited(110, 'e1', 'src/a.js'));
    s.append(M.turnEnded(500));
    s.append(M.tick(30000));
    const r = replayFolder(s.dir);
    assert.strictEqual(r.ok, true, r.words);
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
    const facts = sessionFacts(home, path.basename(s.dir));
    assert.ok(facts.witnesses && facts.witnesses.joint, JSON.stringify(facts));
    assert.deepStrictEqual(facts.witnesses.joint.unproven, ['src/a.js'], 'no watch row in this log: the edit the Sentinel did not record is unproven');
    assert.ok(facts.witnesses.sentence.startsWith('Seen by both witnesses: no agent edit fell inside the watched folders'), facts.witnesses.sentence);
  } finally {
    rmrf(home);
  }
});

runAll('joint-coverage');
