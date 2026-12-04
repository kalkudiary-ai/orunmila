// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/docs-surfaces.js — DOC3 (LD340; CLAUDE.md close-out items 5 and 6: every surface brought up to date at each
 * phase's end). The skill a user's agent reads first (SKILL.md) names what Orunmila does now: the three lenses and how
 * each is installed, the session report, the trailer, the claims block, `orunmila update`, what an install leaves in
 * Orunmila's home, and the trail page's 3D Map; and no longer says the lenses are two. A lag guard, not a review: the
 * close-out still reads each surface whole.
 */

const { assert, fs, path, ROOT, it, runAll } = require('./helpers');

it('DOC3 (LD340): SKILL.md names every lens, command and page a user can reach now', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  const want = ['The Babaláwo', 'install --with-judge', 'report --verdicts', 'orunmila trailer', 'orunmila-claims', 'ORUNMILA_CLAIMS_BLOCK', 'orunmila update', '~/.orunmila/bin/orunmila-start.js', '3D Map'];
  assert.deepStrictEqual(want.filter((w) => !skill.includes(w)), []);
  assert.ok(!skill.includes('It has two lenses'), 'three lenses now');
});

it("DOC4 (LD348): the help names every intake subcommand the intake's own usage lists, and says report --verdicts replaces html", () => {
  const { spawnSync } = require('child_process');
  const cli = path.join(ROOT, 'bin', 'orunmila.js');
  const help = spawnSync(process.execPath, [cli], { encoding: 'utf8' }).stdout;
  const usage = spawnSync(process.execPath, [cli, 'intake'], { encoding: 'utf8' });
  const subs = (usage.stdout + usage.stderr).split('orunmila intake ')[1].trim().split('|');
  assert.ok(subs.length >= 6, subs.join(' '));
  const intakeLines = help.split('\n').filter((l) => l.trim().startsWith('orunmila intake '));
  const named = new Set(intakeLines.flatMap((l) => l.trim().split(/\s+/)[2].split('|')));
  assert.deepStrictEqual(subs.filter((s) => !named.has(s)), []);
  const html = help.split('\n').find((l) => l.trim().startsWith('orunmila html '));
  assert.ok(html && html.includes('report --verdicts'), html);
});

it('DOC4 (LD348): the README no longer says hooks name the package path, and SECURITY.md names the intake on Windows', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(!readme.includes('node "<path to the installed package>/src/capture/claude-code/<hook>.js"'), 'hooks run the starter since PM2b');
  const sec = fs.readFileSync(path.join(ROOT, 'SECURITY.md'), 'utf8');
  assert.ok(sec.includes('named pipe') && sec.includes('intake/address'), 'the Windows pipe and its address file');
});

// DOC5 (the in-house dev, LD344 §1.2: "The README is too much at once. No clear way in for a contributor; it reads as
// written for agents"): the README is a short way in, the whole reference is docs/GUIDE.md, and CONTRIBUTING.md
// carries a map of the system.
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
/** Every inline markdown link target in a file, with the file it is relative to. */
function linksOf(f) {
  const t = read(f);
  const out = [];
  let i = 0;
  while ((i = t.indexOf('](', i)) >= 0) {
    const j = t.indexOf(')', i + 2);
    if (j < 0) break;
    out.push(t.slice(i + 2, j).split(' ')[0]);
    i = j;
  }
  return out;
}

it('DOC5 (LD358): the README is a short way in: under 260 lines, a "Start here" table, and the guide one link away', () => {
  const readme = read('README.md');
  const lines = readme.split('\n').length;
  assert.ok(lines < 260, `the README is ${lines} lines`);
  assert.ok(readme.includes('## Start here'), 'a way in, first');
  assert.ok(readme.includes('](docs/GUIDE.md)'), 'the guide is linked');
  assert.ok(readme.includes('](CONTRIBUTING.md)'), 'and the contributor guide');
});

it('DOC5 (LD358): the README names three lenses, as the help and SKILL.md do, never two', () => {
  const readme = read('README.md');
  assert.ok(!readme.includes('The two lenses') && !readme.includes('two different jobs'), 'two lenses is stale');
  for (const lens of ['The Stain Map', 'The Closeout Gate', 'The Babaláwo']) assert.ok(readme.includes(lens), lens);
});

it('DOC5 (LD358): every table row the README shows is the guide\'s too, word for word, so the two cannot drift', () => {
  const guide = read('docs/GUIDE.md');
  // Every table row, by the section it sits in; the "Start here" table points elsewhere, so it is the README's own.
  let section = '';
  const rows = [];
  for (const l of read('README.md').split('\n')) {
    if (l.startsWith('## ')) section = l;
    else if (l.startsWith('| ') && section !== '## Start here') rows.push(l);
  }
  assert.ok(rows.length >= 10, `${rows.length} rows`);
  assert.deepStrictEqual(rows.filter((r) => !guide.includes(r)), []);
});

it('DOC5 (LD358): every relative link in the README, the guide and CONTRIBUTING.md reaches a file that exists', () => {
  const bad = [];
  for (const f of ['README.md', 'docs/GUIDE.md', 'CONTRIBUTING.md']) {
    for (const target of linksOf(f)) {
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const file = path.join(ROOT, path.dirname(f), decodeURI(target.split('#')[0]));
      if (!fs.existsSync(file)) bad.push(`${f} -> ${target}`);
    }
  }
  assert.deepStrictEqual(bad, []);
});

/** GitHub's anchor for each heading of a markdown file: lower case, punctuation dropped, spaces to hyphens, a repeat
 * numbered -1, -2 (as github-slugger does). Headings inside fenced code are not headings. */
function anchorsOf(file) {
  const out = new Set();
  const seen = new Map();
  let fenced = false;
  for (const l of read(file).split('\n')) {
    if (l.startsWith('```')) fenced = !fenced;
    if (fenced || !/^#{1,6} /.test(l)) continue;
    const base = l.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

it("SW5 (the close-out's sweep, 2026-11-29): every link's #anchor in the README, START, the guide, CONTRIBUTING.md and SECURITY.md names a heading its file has", () => {
  // The README's "Details in the changelog" link named 1.0.0's old date after the changelog was redated (b71183a).
  const bad = [];
  for (const f of ['README.md', 'docs/START.md', 'docs/GUIDE.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
    for (const target of linksOf(f)) {
      if (/^(https?:|mailto:)/.test(target) || !target.includes('#')) continue;
      const [file, anchor] = target.split('#');
      const into = file ? path.relative(ROOT, path.join(ROOT, path.dirname(f), decodeURI(file))) : f;
      if (!into.endsWith('.md')) continue;
      if (!anchorsOf(into).has(decodeURIComponent(anchor))) bad.push(`${f} -> ${target}`);
    }
  }
  assert.deepStrictEqual(bad, [], `no such heading: ${bad.join('; ')}`);
});

it("DOC5 (LD358): CONTRIBUTING.md maps the system: every folder in src/ is named, and the update check is the tool's one network call", () => {
  const c = read('CONTRIBUTING.md');
  assert.ok(c.includes('## A map of the system'), 'the map');
  const dirs = fs.readdirSync(path.join(ROOT, 'src'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.deepStrictEqual(dirs.filter((d) => !c.includes(`src/${d}/`)), []);
  assert.ok(!c.includes('"phone-home" version checks'), 'stale: the daily update check exists since UD1');
  assert.ok(c.includes('orunmila update'), 'the one network call, named');
});

// DOC6 (Phase 7; brief v4 lines 719-733): the docs for a reader who has never heard of Orunmila.
it("DOC6: docs/START.md has each part the brief asks for, the README's first table sends a new user there, and the vocabulary names the brief's terms", () => {
  const start = read('docs/START.md');
  for (const h of ['## What it is', '## Install, and your first session', '## Reading a session report', '## The words Orunmila uses', '## What it defends against, and what it does not', '## What it stores, where, and for how long', '## Which agents are supported']) assert.ok(start.includes(h + '\n'), h);
  for (const term of ['| Orunmila |', '| Glove |', '| Sentinel |', '| Mark (àmì) |', '| Ọpọ́n |', '| Odù |', '| Babaláwo |', '| Law gate |', '| Ọ̀pẹ̀lẹ̀ |']) assert.ok(start.includes(term), term);
  for (const part of ['Output 2 (Ọ̀pẹ̀lẹ̀)', 'Output 3', 'administrator rights', 'Whether a record is complete', '`orunmila leak-check`', '`orunmila retention --keep-days N --yes`']) assert.ok(start.includes(part), part);
  assert.ok(read('README.md').includes('| [docs/START.md](docs/START.md) |'), 'the README sends a new user to it');
});

it("DOC6 (lines 727-732): the support table is the same in START.md, the README and the guide, and says what src/capture/support.js says", () => {
  const { supportOf } = require('../src/capture/support');
  const rows = (text) => text.split('\n').filter((l) => /^\| (Claude Code|Cursor|Gemini CLI, Codex, Continue, Antigravity, Generic|Aider|Windsurf) \| [A-Z]/.test(l));
  const start = rows(read('docs/START.md'));
  assert.strictEqual(start.length, 5);
  assert.deepStrictEqual(rows(read('README.md')), start);
  assert.ok(start.every((r) => read('docs/GUIDE.md').includes(r)));
  assert.strictEqual(supportOf('claude-code').status, 'supported');
  // CU2: Cursor's row from test 49's result, the same limits the report's source states; CG1 (LD394): its gate.
  for (const w of ['tested on real sessions', "Cursor's command-line agent", 'test 49', 'the Closeout Gate, whose block arrives as an automatic follow-up message', 'not yet run there']) assert.ok(start[1].includes(w) && supportOf('cursor').words.includes(w), `Cursor row: ${w}`);
  assert.ok(start[3].includes('sentinel only') && start[4].includes('No adapter exists'));
});

it("SW4 (the close-out's sweep): the help names both agents the Closeout Gate runs for", () => {
  const help = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'help'], { encoding: 'utf8' }).stdout;
  assert.ok(help.includes('claude-code and cursor. 2 of its 6 laws block'), help);
  assert.ok(!help.includes('claude-code only. 2 of'), 'the old words are gone');
});

it("SW1 (Phase 7's sweep): the help sends a new user to docs/START.md, and says when html goes (no sooner than 2.0.0)", () => {
  const help = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'help'], { encoding: 'utf8' }).stdout;
  assert.ok(help.includes('docs/START.md (new to Orunmila)'), help);
  assert.ok(help.includes('report --verdicts --html replaces it; removed no sooner than 2.0.0'), help);
});

// F6 (the 1.1.0 surface check, 2026-12-04): with the laws lock on by default since 1.1.0, ORUNMILA_LAWS=off works from
// the user's own shell, not from a project's .claude settings. The help, `orunmila lenses` and install's law review
// said only "for one session", so a user could set it in the project and find it ignored.
it("F6: the help, `lenses` and install's law review say ORUNMILA_LAWS=off works from your own shell", () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const cli = path.join(ROOT, 'bin', 'orunmila.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-f6-'));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  const env = { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_UPDATES: '0' };
  const out = (a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', cwd: proj, env, input: '' }).stdout;
  try {
    assert.ok(out(['help']).includes('ORUNMILA_LAWS=off, in your own shell, disables the gate for one session'), 'the help');
    const lenses = out(['lenses']);
    assert.ok(lenses.includes('ORUNMILA_LAWS=off (your shell)'), 'the lens table');
    assert.ok(lenses.includes("the laws lock on (the default), a project's .claude settings cannot set it"), 'the note under it');
    assert.ok(out(['install', '--with-gate']).includes('Turn the whole gate off for a session: ORUNMILA_LAWS=off, in your own shell'), "install's law review");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// RS1-RS5 (O, 2026-12-04: "make these fixes required for every version update"): the 1.1.0 surface check found each
// of these behind the tool it describes; each test holds one fix, so a release cannot ship with it lagging again.
it('RS1 (F14): the measurement write-up gives the number of suites npm test runs', () => {
  const src = read('test/all.js');
  const decl = src.slice(src.indexOf('const SUITES = ['), src.indexOf('];', src.indexOf('const SUITES = [')) + 1);
  const suites = JSON.parse(decl.replace('const SUITES = ', '').replace(/'/g, '"'));
  const line = read('docs/MEASURING_AGENT_CLAIMS.md').split('\n').find((l) => l.startsWith('npm test '));
  assert.ok(line && line.includes(`(${suites.length} on `), `${suites.length} suites; the write-up says: ${line}`);
});

it('RS2 (F5): the new-user page and the orunmila skill say how to turn it off: orunmila uninstall', () => {
  for (const f of ['docs/START.md', 'skills/orunmila/SKILL.md']) assert.ok(read(f).includes('orunmila uninstall'), f);
});

it("RS3 (F6): SKILL.md says the laws lock is on and ORUNMILA_LAWS=off works from the user's own shell", () => {
  const skill = read('SKILL.md');
  assert.ok(skill.includes('The laws lock is on by default'), 'the lock');
  assert.ok(skill.includes("ORUNMILA_LAWS=off                         # disable the gate for one session, set in the user's own shell"), 'the switch');
});

it("RS4 (F4): npm's one-line description is the README's opening clause", () => {
  const clause = require('../package.json').description.split(':')[0].toLowerCase();
  const opening = read('README.md').split('\n\n')[1].replace(/\s+/g, ' ').toLowerCase();
  assert.ok(opening.includes(clause), `"${clause}" is not in the README's opening: ${opening.slice(0, 200)}`);
});

it('RS5 (F13): no heading of docs/SCHEMA.md calls released fields unreleased', () => {
  const heads = read('docs/SCHEMA.md').split('\n').filter((l) => /^#{1,6} /.test(l));
  assert.deepStrictEqual(heads.filter((h) => h.includes('(unreleased)')), []);
});

it('DOC5 (LD358): the help sends a reader to the guide as well as the README', () => {
  const { spawnSync } = require('child_process');
  const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js')], { encoding: 'utf8' }).stdout;
  const docs = help.split('\n').find((l) => l.startsWith('Docs:'));
  assert.ok(docs && docs.includes('docs/GUIDE.md'), docs);
});

// GATE5 (LD416): the three Closeout Gate switches the law-gate fixes added, and the Leopard checker's new flag, are named
// where the other switches are: the guide's gate section, the changelog's section for the release that shipped them
// (Unreleased until 1.1.0 was dated, O, 2026-12-04) and SKILL.md's gate section.
it("GATE5 (LD416): the guide, the changelog's 1.1.0 section and SKILL.md name the gate's three new switches, and the changelog names the checker's --include-sub-agents", () => {
  const switches = ['ORUNMILA_GATE_SESSION_RECEIPTS', 'ORUNMILA_GATE_READ_CONTENT', 'ORUNMILA_GATE_ADMISSIONS'];
  const guide = read('docs/GUIDE.md');
  const section = read('CHANGELOG.md').split('\n## [1.1.0]')[1].split('\n## [')[0];
  const skill = read('SKILL.md');
  for (const s of switches) {
    assert.ok(guide.includes(`${s}=1`), `the guide: ${s}`);
    assert.ok(section.includes(`\`${s}=1\``), `the changelog's 1.1.0 section: ${s}`);
    assert.ok(skill.includes(`\`${s}=1\``), `SKILL.md: ${s}`);
  }
  assert.ok(section.includes('--include-sub-agents'), "the changelog names the checker's flag");
});

runAll('docs-surfaces');
