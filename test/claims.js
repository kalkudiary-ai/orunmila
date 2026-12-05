// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/claims.js — claim capture without AI (Phase 3 slice C2, LD186; brief v4
 * lines 431-433, 443; guarantee 8): a `claimed` mark's text, as the raw log
 * holds it, read by today's rule-based reader into file claims and command
 * claims, for station 6's phantom-claim check (C3). The labelled corpus
 * (test/cases/laws/green-corpus.json) goes through marks; the other sentences
 * are made up, labelled so (brief line 761).
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { makeLog, M } = require('./helpers-opon');
const { claimsOf } = require('../src/opon/corroborate/claims');
const { loadCorpus, DEFAULT_CORPUS } = require('../scripts/laws-corpus');

/** Write each text as a `claimed` mark (the Glove's agent_claim) and read the marks back from the raw log. */
function throughLog(texts, detail = {}) {
  const base = tmpDir();
  try {
    const log = makeLog(base);
    texts.forEach((text, i) => log.append({ ...M.claimed(i * 10, `t${i + 1}`), detail: { text, ...detail } }));
    const lines = fs.readFileSync(path.join(log.dir, 'raw.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return lines.filter((m) => m.says === 'claimed');
  } finally {
    rmrf(base);
  }
}
const shape = (cs) => cs.map((c) => [c.files, c.commands]);

it('the verb list (LD203 (b), LD288): with ORUNMILA_EDIT_VERBS=1 "I edited src/b.js." and its kin are file claims the gate and the Ọpọ́n check; without it, none (off by default, a change to the live gate)', () => {
  const { execFileSync } = require('child_process');
  const probe = (on) =>
    JSON.parse(
      execFileSync(process.execPath, ['-e', "const { extractClaims } = require('./src/reconcile/claim-extractor'); console.log(JSON.stringify(['I edited src/b.js.', 'We modified src/c.ts.', 'I rewrote lib/d.js.', 'Patched src/e.js.', 'Nothing was edited.'].map((t) => extractClaims(t).map((c) => c.targets.map((x) => x.value)))))"], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, ORUNMILA_EDIT_VERBS: on ? '1' : '' },
        encoding: 'utf8',
      }),
    );
  // The reader names a target by its file name, and a claim with no target ("Nothing was edited.", as "Nothing was
  // updated." today) has nothing to check.
  assert.deepStrictEqual(probe(true), [[['b.js']], [['c.ts']], [['d.js']], [['e.js']], [[]]]);
  assert.deepStrictEqual(probe(false), [[], [], [], [], []]);
});

it('C2 the corpus through marks: every sentence labelled fire gives a command claim, every one labelled silent gives no claim of either kind', () => {
  const corpus = loadCorpus(DEFAULT_CORPUS);
  const marks = throughLog(corpus.cases.map((c) => c.text));
  assert.strictEqual(marks.length, corpus.cases.length);
  const wrong = [];
  corpus.cases.forEach((c, i) => {
    assert.strictEqual(marks[i].source, 'agent_claim', 'the closing claim is the Glove\'s agent_claim mark');
    const cs = claimsOf(marks[i], { strictProof: !!c.strict });
    const fires = cs.some((x) => x.commands.length > 0);
    const any = cs.some((x) => x.commands.length || x.files.length);
    if (c.expect === 'fire' ? !fires : any) wrong.push(`${c.expect}: ${c.text}`);
  });
  assert.deepStrictEqual(wrong, [], `${wrong.length} of ${corpus.cases.length} wrong`);
});

it('C2 file claims and command claims: each claim keeps the paths as written and the execution phrases; a target inherited from an earlier sentence makes no file claim', () => {
  const [m] = throughLog(['I updated `src/config.ts` and added a test in test/a.test.js. All tests pass.']);
  const cs = claimsOf(m);
  assert.deepStrictEqual(shape(cs), [[['src/config.ts'], []], [['test/a.test.js'], []], [[], ['tests pass']]]);
  assert.deepStrictEqual(cs.map((c) => c.text), ['I updated `src/config.ts`', 'added a test in test/a.test.js.', 'All tests pass.']);
  // An action verb and a verification word, no path of its own: the reader lends it login.js, which makes no file claim.
  const [n] = throughLog(['I added validation to src/login.js. I cleaned up, tested.']);
  assert.deepStrictEqual(shape(claimsOf(n)), [[['src/login.js'], []], [[], ['tested']]], 'the lent path is no file claim of the second sentence');
  // "verified" alone is satisfiable by reading: no command claim (LD186 (2)).
  const [v] = throughLog(['I added validation to src/login.js. I refactored it, which is now verified.']);
  assert.deepStrictEqual(shape(claimsOf(v)), [[['src/login.js'], []]]);
});

it('C2: a path only mentioned, with no action verb used, is no file claim; a hedged claim is tagged', () => {
  const [quoted, hedged] = throughLog(['The template says "I updated config.ts".', 'I added some basic validation to src/login.js.']);
  assert.deepStrictEqual(shape(claimsOf(quoted)), []);
  const cs = claimsOf(hedged);
  assert.deepStrictEqual(shape(cs), [[['src/login.js'], []]]);
  assert.strictEqual(cs[0].hedged, true);
});

it('C2 guarantee 10\'s rule in capture: a claim whose text could not be confirmed (N10) gives no claims; a mark that is no claim gives none', () => {
  const [m] = throughLog(['I updated src/config.ts. All tests pass.'], { claim_unconfirmed: true });
  assert.deepStrictEqual(claimsOf(m), []);
  assert.deepStrictEqual(claimsOf(M.prompted(0)), []);
});


it('RN-F04: distinct qualified file targets survive matching basenames', () => {
  const claim = { says: 'claimed', detail: { text: 'I updated frontend/format.js and backend/format.js.' } };
  assert.deepStrictEqual(claimsOf(claim).flatMap(c => c.files), ['frontend/format.js', 'backend/format.js']);
  claim.detail.text = 'I updated frontend/format.js and frontend/format.js.';
  assert.deepStrictEqual(claimsOf(claim).flatMap(c => c.files), ['frontend/format.js']);
});


runAll('claims');
