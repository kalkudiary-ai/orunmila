#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/release-surface-check.js — RS (O, 2026-12-04: "make these fixes required for every version update"). After
 * every release, before any publicity, check that what the public meets is the release: the 1.1.0 surface check found
 * GitHub's Latest badge two versions behind, a repository description claiming more agents than the support table, and
 * a live demo page a release behind. The documents themselves are held by npm test (test/docs-surfaces.js RS1-RS5 and
 * F6); these are the parts outside the repository.
 *
 *   node scripts/release-surface-check.js [--version X.Y.Z] [--live-copy DIR] [--pages URL]
 *
 * Checks, each printed PASS or FAIL with what it saw; exit 1 if any FAIL, 2 if it could not run:
 *   1 npm's `latest` is the version
 *   2 every file of npm's package equals the same path at the tag vX.Y.Z, byte for byte
 *   3 npm's provenance names RevSheggs/orunmila and the tag's commit
 *   4 GitHub's latest release is vX.Y.Z, not a draft
 *   5 GitHub's repository description begins with the published package's description
 *   6 the live demo page's visible text equals the demo page the published version renders
 *   7 with --live-copy: that clone's HEAD is the tag's commit
 *
 * It reads public endpoints only (npm's registry, GitHub's API without a token, the Pages site) and writes only
 * into a temporary folder it removes. Not in the package. By OS: npm runs as npm.cmd on Windows; tar is the system's
 * (on Windows 10 and later); paths are joined with path.join.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const REPO = 'RevSheggs/orunmila';
const ROOT = path.join(__dirname, '..');

/** The text a reader sees in an HTML page: every text node outside script and style, whitespace collapsed, in order. */
function visibleText(html) {
  const body = String(html).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  return body
    .split(/<[^>]*>/)
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** The first difference between two lists of text lines, or null when they are equal. */
function firstDifference(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return { at: i, live: a[i], release: b[i] };
  return null;
}

/** Whether a repository description starts with the package's description, compared without case or spacing. */
function descriptionMatches(repoDescription, packageDescription) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return norm(packageDescription).length > 0 && norm(repoDescription).startsWith(norm(packageDescription));
}

function get(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'orunmila-release-surface-check', Accept: 'application/json, text/html' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(get(new URL(res.headers.location, url).href));
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      })
      .on('error', reject);
  });
}

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (bin, args, opts = {}) => execFileSync(bin, args, { encoding: 'utf8', shell: process.platform === 'win32' && bin === npmBin, ...opts });

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
}

async function main() {
  const version = arg('--version', require(path.join(ROOT, 'package.json')).version);
  const tag = `v${version}`;
  const pages = arg('--pages', 'https://revsheggs.github.io/orunmila/');
  const results = [];
  const check = (n, name, ok, saw) => results.push({ n, name, ok, saw });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-rsc-'));
  try {
    const tagCommit = run('git', ['-C', ROOT, 'rev-parse', `${tag}^{commit}`]).trim();

    const latest = JSON.parse(run(npmBin, ['view', 'orunmila', 'dist-tags', '--json'], { cwd: tmp })).latest;
    check(1, "npm's latest", latest === version, `latest ${latest}, release ${version}`);

    run(npmBin, ['pack', `orunmila@${version}`, '--silent'], { cwd: tmp });
    run('tar', ['-xzf', `orunmila-${version}.tgz`], { cwd: tmp });
    const pkgDir = path.join(tmp, 'package');
    const files = [];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.relative(pkgDir, path.join(d, e.name)).split(path.sep).join('/'))));
    walk(pkgDir);
    const differ = files.filter((f) => {
      try {
        return !execFileSync('git', ['-C', ROOT, 'show', `${tag}:${f}`]).equals(fs.readFileSync(path.join(pkgDir, f)));
      } catch {
        return true;
      }
    });
    check(2, "npm's files equal the tag", differ.length === 0, `${files.length} files, ${differ.length} differ${differ.length ? ': ' + differ.slice(0, 5).join(', ') : ''}`);

    const att = await get(`https://registry.npmjs.org/-/npm/v1/attestations/orunmila@${version}`);
    let prov = null;
    if (att.status === 200) {
      for (const a of JSON.parse(att.body).attestations || []) {
        const st = JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
        const dep = (((st.predicate || {}).buildDefinition || {}).resolvedDependencies || [])[0];
        if (dep) prov = { uri: dep.uri, commit: (dep.digest || {}).gitCommit };
      }
    }
    check(3, 'provenance names the tag', !!prov && prov.uri.includes(`github.com/${REPO}`) && prov.commit === tagCommit, prov ? `${prov.uri} at ${prov.commit}; tag ${tagCommit}` : `no provenance (HTTP ${att.status})`);

    const rel = await get(`https://api.github.com/repos/${REPO}/releases/latest`);
    const relJson = rel.status === 200 ? JSON.parse(rel.body) : {};
    check(4, "GitHub's latest release", relJson.tag_name === tag && relJson.draft === false, rel.status === 200 ? `latest ${relJson.tag_name}, draft ${relJson.draft}` : `HTTP ${rel.status}`);

    const repo = await get(`https://api.github.com/repos/${REPO}`);
    const desc = repo.status === 200 ? JSON.parse(repo.body).description : null;
    const pkgDesc = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).description;
    check(5, "GitHub's description", descriptionMatches(desc, pkgDesc), `repository: "${desc}"; package: "${pkgDesc}"`);

    const home = path.join(tmp, 'home');
    fs.mkdirSync(home);
    const demo = path.join(tmp, 'demo.html');
    execFileSync(process.execPath, [path.join(pkgDir, 'bin', 'orunmila.js'), 'demo', '--out', demo], { env: { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_UPDATES: '0' }, stdio: 'ignore' });
    const live = await get(pages);
    const diff = live.status === 200 ? firstDifference(visibleText(live.body), visibleText(fs.readFileSync(demo, 'utf8'))) : { at: -1 };
    check(6, 'the live demo page', live.status === 200 && diff === null, live.status !== 200 ? `HTTP ${live.status} from ${pages}` : diff ? `first difference at text line ${diff.at}: live "${diff.live}", release "${diff.release}"` : `${pages} shows the demo ${version} renders`);

    const copy = arg('--live-copy', null);
    if (copy) {
      const head = run('git', ['-C', copy, 'rev-parse', 'HEAD']).trim();
      check(7, 'the live copy', head === tagCommit, `${copy} at ${head}; tag ${tagCommit}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.n} ${r.name}: ${r.saw}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} passed${failed ? '; a FAIL is fixed before publicity' : ''}.`);
  return failed ? 1 : 0;
}

module.exports = { visibleText, firstDifference, descriptionMatches };

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`release-surface-check could not run: ${e.message}`);
      process.exit(2);
    },
  );
}
