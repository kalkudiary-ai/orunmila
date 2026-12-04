// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/update.js — PM2c1 (LD332; Phase 5 plan section 6, Q33; LD268: Orunmila's own updates are not calls to work):
 * `orunmila update` asks the registry for the latest version, downloads it, checks npm's integrity hash, unpacks it into
 * Orunmila's home, runs the new version's self-check, and switches `runtime/current` to it only while no session is
 * held, keeping the version it ran as `runtime/previous`; each switch, and each failed self-check, goes into the update
 * log (PM2a). The registry here is a fake one on 127.0.0.1, serving a package packed from this repository with its
 * version set to 9.9.9; the home and project are throwaway folders. Nothing reaches the internet.
 */

const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { installRuntime } = require('../src/runtime/install');
const { untar } = require('../src/runtime/untar');
const { readUpdatesLog } = require('../src/opon/ledger/updates');

const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const sri = (buf) => 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64');

/** This repository packed with its version set to `version` (and, with `lie`, its CLI saying another). */
function packed(base, version, { lie = null } = {}) {
  const src = path.join(base, `src-${version}${lie ? '-lie' : ''}`);
  fs.mkdirSync(src, { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const f of pkg.files) if (fs.existsSync(path.join(ROOT, f))) fs.cpSync(path.join(ROOT, f), path.join(src, f), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ ...pkg, version, scripts: {} }, null, 2));
  if (lie) {
    const cli = path.join(src, 'bin', 'orunmila.js');
    fs.writeFileSync(cli, fs.readFileSync(cli, 'utf8').replace("console.log(require('../package.json').version);", `console.log('${lie}');`));
  }
  const r = spawnSync(npm, ['pack', '--pack-destination', base, src], { encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, npm_config_update_notifier: 'false' } });
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(path.join(base, r.stdout.trim().split('\n').pop()));
}

/**
 * A registry on 127.0.0.1 offering `latest` as `tgz`, its integrity `integrity` (npm's own by default). SEC8 (R3-2):
 * `attestations`, the document it serves at npm's attestations address for that version: by default an empty one, so the
 * in-process tests reach their stubbed publisher check; `null` answers 404, as a registry with no provenance does.
 */
async function registry(latest, tgz, integrity = sri(tgz), { attestations = { attestations: [] } } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const port = server.address().port;
    if (req.url === '/orunmila') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ name: 'orunmila', 'dist-tags': { latest }, versions: { [latest]: { name: 'orunmila', version: latest, dist: { tarball: `http://127.0.0.1:${port}/orunmila/-/orunmila-${latest}.tgz`, integrity } } } }));
    }
    if (req.url === `/orunmila/-/orunmila-${latest}.tgz`) return res.end(tgz);
    if (req.url === `/-/npm/v1/attestations/orunmila@${latest}` && attestations) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify(attestations));
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) };
}

/** `orunmila update` through the CLI (async, so the registry in this process can answer); the real publisher check runs. */
function cli(home, reg, extra = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'update', ...extra], { env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_REGISTRY: reg.url, ORUNMILA_INTAKE_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (status) => resolve({ status, out }));
  });
}

// SEC8 (R3-2): a package packed here carries no provenance attestation, so the mechanics of an update (download, integrity,
// self-check, switch, the wait for a held session) are driven in this process with the publisher check standing in as
// passed; the check itself is tested below on the real public attestation of 1.0.1, and through the CLI, where it refuses.
const PUBLISHED_BY_O = { ok: true, identity: { repository: 'https://github.com/RevSheggs/orunmila', workflow: 'https://github.com/RevSheggs/orunmila/.github/workflows/release.yml@refs/heads/main', run: 'https://github.com/RevSheggs/orunmila/actions/runs/1/attempts/1', issuer: 'https://token.actions.githubusercontent.com' }, log_index: '1' };
const heldOf = (home) => async () => {
  try {
    const h = JSON.parse(fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8'));
    return Array.isArray(h) && h.length > 0;
  } catch {
    return false; // no held list: nothing to resume (as the CLI reads it with no intake running)
  }
};
async function update(home, reg, { publisher = () => PUBLISHED_BY_O } = {}) {
  const { updateNow } = require('../src/runtime/update');
  const r = await updateNow({ home, registry: reg.url, held: heldOf(home), publisher });
  return { status: r.status === 'refused' || r.status === 'failed' ? 1 : 0, out: `${r.status}: ${r.words}`, result: r };
}
const current = (home) => fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8').trim();
const starterVersion = (home) => spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'bin/orunmila.js', '--version'], { encoding: 'utf8' }).stdout.trim();

let shared = null;
/** One packed 9.9.9 for the tests that need a good one (packing takes seconds). */
function good(base) {
  if (!shared) shared = packed(base, '9.9.9');
  return shared;
}
const keep = tmpDir();

it('PM2c1: a newer version offered, no session held: downloaded, integrity checked, self-checked, switched to; the old one kept as previous; one update record; the starter runs the new one', async () => {
  const base = tmpDir();
  const reg = await registry('9.9.9', good(keep));
  try {
    const home = path.join(base, 'h');
    const before = installRuntime({ home, from: ROOT }).folder;
    const r = await update(home, reg);
    assert.strictEqual(r.status, 0, r.out);
    assert.ok(r.out.includes(`switched from ${VERSION} to 9.9.9`), r.out);
    assert.ok(/^9\.9\.9_[0-9a-f]{12}$/.test(current(home)), current(home));
    assert.strictEqual(fs.readFileSync(path.join(home, 'runtime', 'previous'), 'utf8').trim(), before);
    assert.strictEqual(starterVersion(home), '9.9.9', 'a hook through the starter now runs 9.9.9');
    const log = readUpdatesLog(home);
    assert.strictEqual(log.ok, true, log.words);
    assert.deepStrictEqual(log.updates.map((u) => [u.from, u.to, u.integrity, u.self_check, u.switched]), [[VERSION, '9.9.9', sri(good(keep)), 'pass', true]]);
    assert.deepStrictEqual(log.updates[0].publisher, PUBLISHED_BY_O.identity, 'SEC8: the record names who published the version it switched to');
    assert.deepStrictEqual(reg.hits, ['/orunmila', '/-/npm/v1/attestations/orunmila@9.9.9', '/orunmila/-/orunmila-9.9.9.tgz'], 'one lookup, one attestations lookup, one download: nothing else asked or sent');
    const again = await update(home, reg);
    assert.deepStrictEqual([again.status, again.out.includes('up to date')], [0, true], again.out);
    assert.strictEqual(reg.hits.filter((h) => h.includes('attestations')).length, 1, 'up to date: no publisher check, nothing to install');
  } finally {
    await reg.close();
    rmrf(base);
  }
});

it('PM2c1: while a session is held, the new version waits, checked, beside the current one; the next update with none held switches to it without downloading again', async () => {
  const base = tmpDir();
  const reg = await registry('9.9.9', good(keep));
  try {
    const home = path.join(base, 'h');
    const before = installRuntime({ home, from: ROOT }).folder;
    fs.mkdirSync(path.join(home, 'intake'), { recursive: true });
    fs.writeFileSync(path.join(home, 'intake', 'held.json'), JSON.stringify(['ses_held'])); // an intake stopped while holding it: its restart resumes it
    const wait = await update(home, reg);
    assert.strictEqual(wait.status, 0, wait.out);
    assert.ok(wait.out.includes('waits until no session is held'), wait.out);
    assert.strictEqual(current(home), before, 'not switched');
    assert.deepStrictEqual(readUpdatesLog(home).updates, [], 'nothing recorded until it switches');
    fs.writeFileSync(path.join(home, 'intake', 'held.json'), '[]');
    const go = await update(home, reg);
    assert.strictEqual(go.status, 0, go.out);
    assert.ok(/^9\.9\.9_/.test(current(home)), go.out);
    assert.strictEqual(reg.hits.filter((h) => h.endsWith('.tgz')).length, 1, 'downloaded once');
    assert.deepStrictEqual(readUpdatesLog(home).updates.map((u) => [u.to, u.switched]), [['9.9.9', true]]);
  } finally {
    await reg.close();
    rmrf(base);
  }
});

it('PM2c1: a download whose integrity is not what the registry says is refused: nothing kept, nothing switched, exit 1', async () => {
  const base = tmpDir();
  const reg = await registry('9.9.9', good(keep), sri(Buffer.from('another package')));
  try {
    const home = path.join(base, 'h');
    const before = installRuntime({ home, from: ROOT }).folder;
    const r = await update(home, reg);
    assert.strictEqual(r.status, 1, r.out);
    assert.ok(r.out.includes('integrity'), r.out);
    assert.strictEqual(current(home), before);
    assert.deepStrictEqual(fs.readdirSync(path.join(home, 'runtime')).sort(), ['current', before].sort(), 'nothing kept');
  } finally {
    await reg.close();
    rmrf(base);
  }
});

it('PM2c1: a version whose self-check fails (its CLI names another version) is not switched to, is removed, and the refusal is recorded', async () => {
  const base = tmpDir();
  const reg = await registry('9.9.9', packed(base, '9.9.9', { lie: '1.0.0' }));
  try {
    const home = path.join(base, 'h');
    const before = installRuntime({ home, from: ROOT }).folder;
    const r = await update(home, reg);
    assert.strictEqual(r.status, 1, r.out);
    assert.ok(r.out.includes('self-check'), r.out);
    assert.strictEqual(current(home), before);
    assert.deepStrictEqual(fs.readdirSync(path.join(home, 'runtime')).sort(), ['current', before].sort());
    assert.deepStrictEqual(readUpdatesLog(home).updates.map((u) => [u.to, u.self_check, u.switched]), [['9.9.9', 'fail', false]]);
  } finally {
    await reg.close();
    rmrf(base);
  }
});

it('PM2c1: an older or equal version offered changes nothing; with no copy installed, update says to install first (through the CLI)', async () => {
  const base = tmpDir();
  const reg = await registry('0.0.1', good(keep));
  try {
    const home = path.join(base, 'h');
    const none = await cli(home, reg);
    assert.deepStrictEqual([none.status, none.out.includes('orunmila install')], [1, true], none.out);
    installRuntime({ home, from: ROOT });
    const r = await cli(home, reg);
    assert.deepStrictEqual([r.status, r.out.includes('up to date')], [0, true], r.out);
    assert.deepStrictEqual(reg.hits.filter((h) => h.endsWith('.tgz') || h.includes('attestations')), [], 'nothing downloaded, no publisher asked for');
  } finally {
    await reg.close();
    rmrf(base);
  }
});

// SEC8 (R3-2, 2026-12-02; LD420, O: "build"): who published the version offered, checked before a byte of it is
// downloaded. npm's registry serves a SLSA provenance attestation for each version published with provenance: a Sigstore
// bundle whose certificate names the GitHub Actions run that published it. The one trusted publisher is a run of O's
// repository, https://github.com/RevSheggs/orunmila. The fixture is the registry's own public document for 1.0.1,
// fetched 2026-12-02 (test/cases/publisher/); the integrity string is that version's from the registry.
const ATTESTED = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', 'publisher', 'attestations-orunmila-1.0.1.json'), 'utf8'));
const INTEGRITY_1_0_1 = 'sha512-KaozVrrZpyunwJ21hZg8SIxzDAi9m/K7lJV5FJfdjp+6wsF74/uDle+Q+aqdKONvPhcnCUSz0hsbzwmC6Df5jg==';
const attested = () => JSON.parse(JSON.stringify(ATTESTED));
const provenanceOf = (doc) => doc.attestations.find((a) => a.predicateType === 'https://slsa.dev/provenance/v1');

it("SEC8 (R3-2): the real attestation of 1.0.1 verifies offline against Sigstore's roots shipped in the package, and names O's repository, workflow and run", () => {
  const { verifyProvenance, TRUSTED, ROOTS } = require('../src/runtime/publisher');
  assert.strictEqual(ROOTS.length, 2, "the intermediate and the root, as Sigstore's trust bundle gives them");
  const r = verifyProvenance({ attestations: attested(), name: 'orunmila', version: '1.0.1', integrity: INTEGRITY_1_0_1 });
  assert.strictEqual(r.ok, true, r.reason);
  assert.strictEqual(r.identity.repository, TRUSTED.repository);
  assert.strictEqual(r.identity.issuer, TRUSTED.issuer);
  assert.ok(r.identity.workflow.startsWith('https://github.com/RevSheggs/orunmila/.github/workflows/release.yml@'), r.identity.workflow);
  assert.ok(r.identity.run.startsWith('https://github.com/RevSheggs/orunmila/actions/runs/'), r.identity.run);
  assert.ok(/^[0-9]+$/.test(r.log_index), r.log_index);
});

it("SEC8 (R3-2): the check refuses, by name, another digest, a changed signature, no provenance, a certificate that is not a leaf, another trusted repository, another version, and a log time outside the certificate's life", () => {
  const { verifyProvenance, ROOTS } = require('../src/runtime/publisher');
  const check = (doc, over = {}) => verifyProvenance({ attestations: doc, name: 'orunmila', version: '1.0.1', integrity: INTEGRITY_1_0_1, ...over });
  const refused = (r, words) => assert.ok(r.ok === false && r.reason.includes(words), `${words}: ${JSON.stringify(r)}`);
  refused(check(attested(), { integrity: 'sha512-' + Buffer.alloc(64, 1).toString('base64') }), 'does not attest orunmila@1.0.1 with the digest');
  let doc = attested();
  const env = provenanceOf(doc).bundle.dsseEnvelope;
  env.signatures[0].sig = Buffer.from(env.signatures[0].sig, 'base64').map((b, i) => (i === 10 ? b ^ 1 : b)).toString('base64');
  refused(check(doc), 'signature does not verify');
  doc = attested();
  doc.attestations = doc.attestations.filter((a) => a.predicateType !== 'https://slsa.dev/provenance/v1');
  refused(check(doc), 'no provenance attestation');
  refused(check({ attestations: [] }), 'no provenance attestation');
  refused(check(null), 'no provenance attestation');
  doc = attested();
  provenanceOf(doc).bundle.verificationMaterial.certificate.rawBytes = new crypto.X509Certificate(ROOTS[0]).raw.toString('base64');
  refused(check(doc), 'issued for no identity provider');
  doc = attested();
  provenanceOf(doc).bundle.verificationMaterial.certificate.rawBytes = Buffer.from('not a certificate').toString('base64');
  refused(check(doc), 'could not be read');
  refused(check(attested(), { trusted: { repository: 'https://github.com/someone-else/orunmila', issuer: 'https://token.actions.githubusercontent.com' } }), 'not https://github.com/someone-else/orunmila');
  refused(check(attested(), { trusted: { repository: 'https://github.com/RevSheggs/orunmila', issuer: 'https://accounts.google.com' } }), 'not https://accounts.google.com');
  refused(check(attested(), { roots: [ROOTS[1]] }), "does not chain to Sigstore's public roots"); // the root alone cannot issue the leaf
  refused(check(attested(), { version: '9.9.9' }), 'does not attest orunmila@9.9.9');
  refused(check(attested(), { integrity: 'sha256-abc' }), 'does not attest');
  doc = attested();
  const entry = provenanceOf(doc).bundle.verificationMaterial.tlogEntries[0];
  entry.integratedTime = String(Number(entry.integratedTime) + 3600);
  refused(check(doc), "logged outside its certificate's validity");
  doc = attested();
  provenanceOf(doc).bundle.verificationMaterial.tlogEntries = [];
  refused(check(doc), 'names no transparency log entry');
  doc = attested();
  const p = JSON.parse(Buffer.from(provenanceOf(doc).bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
  p.predicate.buildDefinition.externalParameters.workflow.repository = 'https://github.com/someone-else/orunmila';
  provenanceOf(doc).bundle.dsseEnvelope.payload = Buffer.from(JSON.stringify(p)).toString('base64');
  refused(check(doc), 'signature does not verify'); // the statement is signed whole: a changed repository breaks the signature first
});

it("SEC8 (R3-2): the bundle's other shapes and faults: a certificate chain in place of the one certificate verifies; no certificate, no envelope, an entry with no bundle, and a root that is not a certificate are each refused by name; a certificate with no SAN gives none; the root alone is a chain of one", () => {
  const { verifyProvenance, sanUri, chainsToRoots, ROOTS } = require('../src/runtime/publisher');
  const check = (doc, over = {}) => verifyProvenance({ attestations: doc, name: 'orunmila', version: '1.0.1', integrity: INTEGRITY_1_0_1, ...over });
  const refused = (r, words) => assert.ok(r.ok === false && r.reason.includes(words), `${words}: ${JSON.stringify(r)}`);
  let doc = attested();
  const vm = provenanceOf(doc).bundle.verificationMaterial;
  vm.x509CertificateChain = { certificates: [{ rawBytes: vm.certificate.rawBytes }] };
  delete vm.certificate;
  assert.strictEqual(check(doc).ok, true, 'the older bundle shape, a chain whose first certificate is the leaf');
  doc = attested();
  delete provenanceOf(doc).bundle.verificationMaterial.certificate;
  refused(check(doc), 'no signing certificate');
  doc = attested();
  delete provenanceOf(doc).bundle.dsseEnvelope;
  refused(check(doc), 'no signed statement');
  doc = attested();
  provenanceOf(doc).bundle.dsseEnvelope.signatures = [];
  refused(check(doc), 'no signed statement');
  doc = attested();
  provenanceOf(doc).bundle = 'not a bundle';
  refused(check(doc), 'no provenance attestation');
  refused(check(attested(), { roots: ['not a certificate'] }), "could not be checked against Sigstore's roots");
  const root = new crypto.X509Certificate(ROOTS[1]);
  assert.strictEqual(sanUri(root), null, "Sigstore's root names no SAN URI");
  assert.strictEqual(chainsToRoots(root, ROOTS), true, 'a root chains to itself');
  assert.strictEqual(chainsToRoots(new crypto.X509Certificate(ROOTS[0]), [ROOTS[1]]), true, 'the intermediate chains to the root');
  assert.strictEqual(chainsToRoots(new crypto.X509Certificate(ROOTS[0]), [ROOTS[0]]), false, 'the intermediate alone is not a root');
});

it('SEC8 (R3-2): the DER readers: an OID is encoded as Fulcio writes it, and an extension not in the certificate is null', () => {
  const { derOid, extensionText, integrityHex } = require('../src/runtime/publisher');
  assert.strictEqual(derOid('1.3.6.1.4.1.57264.1.1').toString('hex'), '060a2b0601040183bf300101');
  assert.strictEqual(derOid('2.5.29.17').toString('hex'), '0603551d11');
  const leaf = new crypto.X509Certificate(Buffer.from(provenanceOf(attested()).bundle.verificationMaterial.certificate.rawBytes, 'base64'));
  assert.strictEqual(extensionText(leaf.raw, '1.3.6.1.4.1.57264.1.12'), 'https://github.com/RevSheggs/orunmila');
  assert.strictEqual(extensionText(leaf.raw, '1.3.6.1.4.1.57264.1.1'), 'https://token.actions.githubusercontent.com', 'the raw-bytes form');
  assert.strictEqual(extensionText(leaf.raw, '1.3.6.1.4.1.57264.1.8'), 'https://token.actions.githubusercontent.com', 'the UTF8String form');
  assert.strictEqual(extensionText(leaf.raw, '1.3.6.1.4.1.57264.1.99'), null);
  assert.strictEqual(integrityHex(INTEGRITY_1_0_1), '29aa3356bad9a72ba7c09db585983c488c730c08bd9bf2bb9495791497dd8e9fbac2c17be3fb8395ef90f9aa9d28e36f3e17270944b3d21b1bcf0982e837f98e');
  assert.strictEqual(integrityHex('sha256-abc'), null);
  assert.strictEqual(integrityHex('sha512-abc'), null, 'not 64 bytes');
});

it("SEC8 (R3-2): through the CLI, a version the registry publishes no provenance for is refused before any byte of it is downloaded, exit 1, naming the way round; one that attests another version's digest is refused too; the publisher check does not load the network file", async () => {
  const base = tmpDir();
  const none = await registry('9.9.9', good(keep), sri(good(keep)), { attestations: null }); // no provenance published: 404
  const other = await registry('9.9.9', good(keep), sri(good(keep)), { attestations: attested() }); // 1.0.1's attestation, offered for 9.9.9
  try {
    const home = path.join(base, 'h');
    const before = installRuntime({ home, from: ROOT }).folder;
    const r = await cli(home, none);
    assert.strictEqual(r.status, 1, r.out);
    assert.ok(r.out.includes('no provenance attestation') && r.out.includes("Orunmila's trusted publisher") && r.out.includes('npm install -g orunmila@9.9.9'), r.out);
    assert.deepStrictEqual(none.hits, ['/orunmila', '/-/npm/v1/attestations/orunmila@9.9.9'], 'the tarball was never asked for');
    assert.strictEqual(current(home), before, 'nothing switched');
    assert.deepStrictEqual(fs.readdirSync(path.join(home, 'runtime')).sort(), ['current', before].sort(), 'nothing kept');
    const o = await cli(home, other);
    assert.strictEqual(o.status, 1, o.out);
    assert.ok(o.out.includes('does not attest orunmila@9.9.9'), o.out);
    assert.deepStrictEqual(other.hits.filter((h) => h.endsWith('.tgz')), [], 'nothing downloaded');
    assert.deepStrictEqual(readUpdatesLog(home).updates, [], 'a refusal before the download is in the words, not in the update log, whose records are self-checks');
    const text = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'publisher.js'), 'utf8');
    for (const m of ['https', 'http', 'net', 'tls', 'dns', 'child_process']) assert.ok(!text.includes(`require('${m}')`), `publisher.js loads ${m}`);
  } finally {
    await none.close();
    await other.close();
    rmrf(base);
  }
});

/** A tar entry (ustar), for the unpacker's own tests. */
function entry(name, data = Buffer.alloc(0), type = '0') {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0);
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
const tgz = (...entries) => zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
/** A pax extended header: each record is "<its own length> key=value\n", the length counting its own digits. */
const pax = (key, value) => {
  const body = ` ${key}=${value}\n`;
  let len = body.length;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return entry('PaxHeader', Buffer.from(`${len}${body}`), 'x');
};

it('PM2c1: the unpacker takes regular files under package/, a long name from a pax header, and refuses a path that leaves the folder, a link, or anything outside package/', () => {
  const long = 'package/' + 'a/'.repeat(60) + 'f.js';
  const files = untar(tgz(entry('package/x.js', Buffer.from('x')), entry('package/d/', Buffer.alloc(0), '5'), pax('path', long), entry('ignored-short-name', Buffer.from('y'))));
  assert.deepStrictEqual(files.map((f) => [f.path, f.data.toString()]), [['x.js', 'x'], [long.slice('package/'.length), 'y']]);
  for (const [bad, words] of [
    [tgz(entry('package/../evil.js', Buffer.from('x'))), 'leaves the package'],
    [tgz(entry('/etc/evil.js', Buffer.from('x'))), 'outside package/'],
    [tgz(entry('package/link', Buffer.alloc(0), '2')), 'not a file or a folder'],
    [tgz(entry('other/x.js', Buffer.from('x'))), 'outside package/'],
  ]) assert.throws(() => untar(bad), (e) => e.message.includes(words), words);
});

it('PM2c1 (LD268): the updater is the one file that reaches the network, and nothing but the update command loads it', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const loaders = [];
  const walk = (rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) for (const n of fs.readdirSync(abs).sort()) walk(path.posix.join(rel, n));
    else if (rel.endsWith('.js')) {
      const text = fs.readFileSync(abs, 'utf8');
      for (const m of text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) if (path.posix.basename(m[1]) === 'registry' || m[1].endsWith('/registry.js')) loaders.push(rel);
    }
  };
  for (const f of pkg.files) walk(f.replace(/\/$/, ''));
  assert.deepStrictEqual(loaders, ['src/runtime/update.js']);
});

// VB1 (O's word, 2026-11-27: "Bump package.json from 0.2.2 before any release"): this branch's version is above the
// last one published (0.2.4, from `main`), so `orunmila update` on a user's 0.2.4 moves to it and never back, and an
// install of this branch is never taken for an older release; package-lock.json says the same version.
it('VB1: the version is above the last published release (0.2.4), and package-lock.json agrees', () => {
  const LAST_PUBLISHED = [0, 2, 4];
  const parts = VERSION.split(/[.+-]/).slice(0, 3).map(Number);
  const cmp = parts.map((n, i) => n - LAST_PUBLISHED[i]).find((d) => d !== 0) || 0;
  assert.ok(cmp > 0, `package.json says ${VERSION}, not above 0.2.4`);
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.deepStrictEqual([lock.version, lock.packages[''].version], [VERSION, VERSION]);
});

// R1 (Phase 7; O, 2026-11-27, LD361: "1.0.0"): output 1's release, the one strangers are asked to trust, ships as 1.0.0,
// the record formats becoming v1 with it; the README's newest "What's new" entry names it. From 1.0.1 (O, 2026-11-30:
// the move to RevSheggs, the Windows lock fix and the owner's name), patches stay on the 1.x line, and the README's
// newest entry names the version the package says it is.
it('R1: the version is on the 1.x line, and the README leads its What\'s new with the version package.json names', () => {
  assert.ok(/^1\.\d+\.\d+$/.test(VERSION), `package.json says ${VERSION}, not a 1.x release`);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const news = readme.slice(readme.indexOf("## What's new"));
  // An entry is a bold paragraph or, since the README study's one-line-per-release lesson, a bulleted one.
  const first = news.split('\n').map((l) => l.replace(/^- /, '')).find((l) => l.startsWith('**'));
  assert.ok(first && first.startsWith(`**${VERSION} `), `the first What's new entry: ${first}`);
});

// SEC6 (LD415; the red team's A14): an update comes over https. http is allowed only to a local mirror on loopback
// (127.0.0.1, ::1 or localhost); any other http host, and so an https->http redirect to one, is refused before a byte.
// 127.9.9.9 stands for a host not on that list: it is in the loopback range, so nothing leaves this machine in either
// run (unpatched, the connection is refused by the port, which is not the https refusal).
it("SEC6 (LD415; the red team's A14): an update over http is refused for any host but a loopback mirror, and a redirect to a remote http host is refused at the hop, each before a byte is read", async () => {
  const reg = require('../src/runtime/registry');
  const refused = (e) => /an update must come over https/.test(e.message);
  await assert.rejects(reg.getJson('http://127.9.9.9:9/orunmila'), refused, 'a remote http registry');
  await assert.rejects(reg.getBuffer('http://127.0.0.1:1/x'), (e) => !refused(e), 'a loopback mirror may be asked (the port refuses, not the rule)');
  // SEC6b (the cold verifier's r4): Node's URL.hostname keeps an IPv6 literal's brackets, so ::1 must match as `[::1]`.
  await assert.rejects(reg.getBuffer('http://[::1]:1/x'), (e) => !refused(e), 'a loopback mirror written [::1] may be asked too (the port refuses, not the rule)');
  const server = http.createServer((req, res) => {
    res.statusCode = 302;
    res.setHeader('location', 'http://127.9.9.9:9/orunmila/-/orunmila-9.9.9.tgz');
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(reg.getBuffer(`http://127.0.0.1:${server.address().port}/orunmila/-/x.tgz`), refused, 'a redirect to a remote http host');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

it('cleanup', () => rmrf(keep));
runAll('update');
