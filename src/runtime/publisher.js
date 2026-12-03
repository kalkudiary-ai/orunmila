// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/runtime/publisher.js — SEC8 (LD420; this round, R3-2): who published the version `orunmila update` is offered,
 * checked before a byte of it is downloaded. npm's registry serves, for each version published with provenance, a
 * SLSA provenance attestation: a statement naming the package and its tarball's digest, signed inside a Sigstore
 * bundle whose certificate names the GitHub Actions run that published it. The one trusted publisher is a run of
 * O's repository, `https://github.com/RevSheggs/orunmila`, under GitHub's OIDC issuer (the trusted publisher O
 * registered on npmjs.com; `.github/workflows/release.yml`). Node's own crypto only; no network here (the updater
 * fetches the attestations document through src/runtime/registry.js and hands it over).
 *
 *   verifyProvenance({ attestations, name, version, integrity, trusted?, roots? })
 *     -> { ok: true, identity: { repository, workflow, run, issuer }, log_index }
 *      | { ok: false, reason }
 *     attestations  the registry's document for `<name>@<version>` (`/-/npm/v1/attestations/<name>@<version>`)
 *     integrity     the tarball's Subresource Integrity string from the registry's version metadata
 *
 * What is checked, in order; the first failure is the reason:
 *   1. the document holds one attestation of predicate type SLSA provenance v1, with a Sigstore bundle;
 *   2. the bundle's certificate (the leaf) chains to Sigstore's public roots shipped here (ROOTS): issued by one of
 *      them, or by an intermediate among them that a root issued; each signature verified;
 *   3. the leaf's Fulcio extensions name the trusted issuer (1.3.6.1.4.1.57264.1.1 or .1.8) and the trusted
 *      repository (1.3.6.1.4.1.57264.1.12 source repository URI); its SAN URI names a workflow of that repository;
 *   4. the DSSE envelope's signature verifies with the leaf's key over the pre-authentication encoding
 *      ("DSSEv1" SP len(type) SP type SP len(payload) SP payload), ECDSA with SHA-256;
 *   5. the statement's subject is `pkg:npm/<name>@<version>` with a sha512 digest equal to `integrity`'s;
 *   6. the predicate's workflow repository is the trusted repository;
 *   7. the transparency log's integration time falls inside the leaf's validity (Fulcio certificates live ten minutes).
 *
 * Stated limits: Rekor's inclusion proof and signed entry timestamp are not verified (Rekor's key is not shipped), so
 * step 7 rests on the bundle's own word for the time; the check does not reach Sigstore's revocation. The trust is the
 * certificate chain to Sigstore's roots and the identity Fulcio put in the certificate, which only a GitHub Actions
 * run of that repository can obtain.
 */

const crypto = require('crypto');

const TRUSTED = Object.freeze({
  repository: 'https://github.com/RevSheggs/orunmila',
  issuer: 'https://token.actions.githubusercontent.com',
});
const PROVENANCE = 'https://slsa.dev/provenance/v1';

// Sigstore's public-good instance: the intermediate and the root, as https://fulcio.sigstore.dev/api/v2/trustBundle
// gave them on 2026-12-02 (the root is valid to 2031-10-05). A new root is a release of Orunmila.
const ROOTS = [
  `-----BEGIN CERTIFICATE-----
MIICGjCCAaGgAwIBAgIUALnViVfnU0brJasmRkHrn/UnfaQwCgYIKoZIzj0EAwMw
KjEVMBMGA1UEChMMc2lnc3RvcmUuZGV2MREwDwYDVQQDEwhzaWdzdG9yZTAeFw0y
MjA0MTMyMDA2MTVaFw0zMTEwMDUxMzU2NThaMDcxFTATBgNVBAoTDHNpZ3N0b3Jl
LmRldjEeMBwGA1UEAxMVc2lnc3RvcmUtaW50ZXJtZWRpYXRlMHYwEAYHKoZIzj0C
AQYFK4EEACIDYgAE8RVS/ysH+NOvuDZyPIZtilgUF9NlarYpAd9HP1vBBH1U5CV7
7LSS7s0ZiH4nE7Hv7ptS6LvvR/STk798LVgMzLlJ4HeIfF3tHSaexLcYpSASr1kS
0N/RgBJz/9jWCiXno3sweTAOBgNVHQ8BAf8EBAMCAQYwEwYDVR0lBAwwCgYIKwYB
BQUHAwMwEgYDVR0TAQH/BAgwBgEB/wIBADAdBgNVHQ4EFgQU39Ppz1YkEZb5qNjp
KFWixi4YZD8wHwYDVR0jBBgwFoAUWMAeX5FFpWapesyQoZMi0CrFxfowCgYIKoZI
zj0EAwMDZwAwZAIwPCsQK4DYiZYDPIaDi5HFKnfxXx6ASSVmERfsynYBiX2X6SJR
nZU84/9DZdnFvvxmAjBOt6QpBlc4J/0DxvkTCqpclvziL6BCCPnjdlIB3Pu3BxsP
mygUY7Ii2zbdCdliiow=
-----END CERTIFICATE-----`,
  `-----BEGIN CERTIFICATE-----
MIIB9zCCAXygAwIBAgIUALZNAPFdxHPwjeDloDwyYChAO/4wCgYIKoZIzj0EAwMw
KjEVMBMGA1UEChMMc2lnc3RvcmUuZGV2MREwDwYDVQQDEwhzaWdzdG9yZTAeFw0y
MTEwMDcxMzU2NTlaFw0zMTEwMDUxMzU2NThaMCoxFTATBgNVBAoTDHNpZ3N0b3Jl
LmRldjERMA8GA1UEAxMIc2lnc3RvcmUwdjAQBgcqhkjOPQIBBgUrgQQAIgNiAAT7
XeFT4rb3PQGwS4IajtLk3/OlnpgangaBclYpsYBr5i+4ynB07ceb3LP0OIOZdxex
X69c5iVuyJRQ+Hz05yi+UF3uBWAlHpiS5sh0+H2GHE7SXrk1EC5m1Tr19L9gg92j
YzBhMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBRY
wB5fkUWlZql6zJChkyLQKsXF+jAfBgNVHSMEGDAWgBRYwB5fkUWlZql6zJChkyLQ
KsXF+jAKBggqhkjOPQQDAwNpADBmAjEAj1nHeXZp+13NWBNa+EDsDP8G1WWg1tCM
WP/WHPqpaVo0jhsweNFZgSs0eE7wYI4qAjEA2WB9ot98sIkoF3vZYdd3/VtWB5b9
TNMea7Ix/stJ5TfcLLeABLE4BNJOsQ4vnBHJ
-----END CERTIFICATE-----`,
];

/** The DER bytes of an object identifier written as dotted decimal. */
function derOid(s) {
  const arcs = s.split('.').map(Number);
  const body = [40 * arcs[0] + arcs[1]];
  for (const a of arcs.slice(2)) {
    const bytes = [];
    let v = a;
    do {
      bytes.unshift(v & 0x7f);
      v = Math.floor(v / 128);
    } while (v > 0);
    for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
    body.push(...bytes);
  }
  return Buffer.from([0x06, body.length, ...body]);
}

/** One DER length at `at`: { len, next }, short or long form (at most 4 length bytes). */
function derLength(buf, at) {
  const b = buf[at];
  if (b === undefined) return null;
  if (b < 0x80) return { len: b, next: at + 1 };
  const n = b & 0x7f;
  if (n < 1 || n > 4 || at + 1 + n > buf.length) return null;
  let len = 0;
  for (let i = 0; i < n; i++) len = len * 256 + buf[at + 1 + i];
  return { len, next: at + 1 + n };
}

/**
 * The value of an X.509 extension by its id, as text, or null: the OCTET STRING after the OID (and an optional
 * BOOLEAN critical flag), holding either raw bytes (Fulcio's 1.1 to 1.6 extensions) or a DER UTF8String (1.8 on).
 * Read from the certificate's DER by finding the OID's bytes; Node's X509Certificate exposes no extension reader.
 */
function extensionText(der, oid) {
  const id = derOid(oid);
  let at = der.indexOf(id);
  while (at >= 0) {
    let p = at + id.length;
    if (der[p] === 0x01 && der[p + 1] === 0x01) p += 3; // BOOLEAN critical
    if (der[p] === 0x04) {
      const l = derLength(der, p + 1);
      if (l && l.next + l.len <= der.length) {
        let body = der.subarray(l.next, l.next + l.len);
        if (body[0] === 0x0c) {
          const inner = derLength(body, 1);
          if (inner && inner.next + inner.len <= body.length) body = body.subarray(inner.next, inner.next + inner.len);
        }
        return body.toString('utf8');
      }
    }
    at = der.indexOf(id, at + 1);
  }
  return null;
}

/** The SAN URI of a certificate, from Node's `URI:...` text. */
function sanUri(cert) {
  const san = String(cert.subjectAltName || '');
  for (const part of san.split(/,\s*/)) if (part.startsWith('URI:')) return part.slice(4);
  return null;
}

/** The leaf chains to a shipped root: issued by a root, or by an intermediate among the roots that a root issued. */
function chainsToRoots(leaf, roots) {
  const certs = roots.map((pem) => new crypto.X509Certificate(pem));
  const issuerOf = (c) => certs.find((r) => c.checkIssued(r) && c.verify(r.publicKey)) || null;
  const isRoot = (c) => c.checkIssued(c) && c.verify(c.publicKey);
  const first = issuerOf(leaf);
  if (!first) return false;
  if (isRoot(first)) return true;
  const second = issuerOf(first);
  return Boolean(second && isRoot(second));
}

function verifyProvenance({ attestations, name, version, integrity, trusted = TRUSTED, roots = ROOTS }) {
  const refuse = (reason) => ({ ok: false, reason });
  const list = attestations && Array.isArray(attestations.attestations) ? attestations.attestations : [];
  const att = list.find((a) => a && a.predicateType === PROVENANCE && a.bundle && typeof a.bundle === 'object');
  if (!att) return refuse(`no provenance attestation (${PROVENANCE}) is published for ${name}@${version}`);
  const vm = att.bundle.verificationMaterial || {};
  const raw = vm.certificate && vm.certificate.rawBytes ? vm.certificate.rawBytes : vm.x509CertificateChain && Array.isArray(vm.x509CertificateChain.certificates) && vm.x509CertificateChain.certificates[0] ? vm.x509CertificateChain.certificates[0].rawBytes : null;
  if (typeof raw !== 'string') return refuse('the attestation carries no signing certificate');
  let leaf;
  try {
    leaf = new crypto.X509Certificate(Buffer.from(raw, 'base64'));
  } catch (e) {
    return refuse(`the attestation's certificate could not be read (${e.message})`);
  }
  let chained;
  try {
    chained = chainsToRoots(leaf, roots);
  } catch (e) {
    return refuse(`the attestation's certificate could not be checked against Sigstore's roots (${e.message})`);
  }
  if (!chained) return refuse("the attestation's certificate does not chain to Sigstore's public roots");
  const der = leaf.raw;
  const issuer = extensionText(der, '1.3.6.1.4.1.57264.1.8') || extensionText(der, '1.3.6.1.4.1.57264.1.1');
  if (issuer !== trusted.issuer) return refuse(`the attestation's certificate was issued for ${issuer === null ? 'no identity provider' : issuer}, not ${trusted.issuer}`);
  const repository = extensionText(der, '1.3.6.1.4.1.57264.1.12');
  const san = sanUri(leaf);
  if (repository !== trusted.repository || typeof san !== 'string' || !san.startsWith(trusted.repository + '/')) {
    return refuse(`the attestation's certificate names ${repository || san || 'no repository'} as its source, not ${trusted.repository}: this version was not published by Orunmila's trusted publisher`);
  }
  const env = att.bundle.dsseEnvelope || {};
  const sig = Array.isArray(env.signatures) && env.signatures[0] && typeof env.signatures[0].sig === 'string' ? env.signatures[0].sig : null;
  if (typeof env.payload !== 'string' || typeof env.payloadType !== 'string' || sig === null) return refuse('the attestation carries no signed statement');
  const payload = Buffer.from(env.payload, 'base64');
  const pae = Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(env.payloadType, 'utf8')} ${env.payloadType} ${payload.length} `, 'utf8'), payload]);
  let signed;
  try {
    signed = crypto.verify('sha256', pae, leaf.publicKey, Buffer.from(sig, 'base64'));
  } catch {
    signed = false;
  }
  if (!signed) return refuse("the attestation's signature does not verify with its certificate's key");
  let statement;
  try {
    statement = JSON.parse(payload.toString('utf8'));
  } catch {
    return refuse("the attestation's statement is not JSON");
  }
  const subject = Array.isArray(statement.subject) ? statement.subject.find((s) => s && s.name === `pkg:npm/${name}@${version}`) : null;
  const hex = integrityHex(integrity);
  if (!subject || !subject.digest || typeof subject.digest.sha512 !== 'string' || hex === null || subject.digest.sha512.toLowerCase() !== hex) {
    return refuse(`the attestation does not attest ${name}@${version} with the digest the registry gives for its package`);
  }
  const p = statement.predicate || {};
  const wf = p.buildDefinition && p.buildDefinition.externalParameters ? p.buildDefinition.externalParameters.workflow : null;
  if (!wf || wf.repository !== trusted.repository) return refuse(`the attested build names ${wf && wf.repository ? wf.repository : 'no repository'} as its source, not ${trusted.repository}`);
  const entry = Array.isArray(vm.tlogEntries) ? vm.tlogEntries[0] : null;
  const t = entry && /^[0-9]+$/.test(String(entry.integratedTime)) ? Number(entry.integratedTime) * 1000 : null;
  if (t === null) return refuse('the attestation names no transparency log entry');
  if (t < new Date(leaf.validFrom).getTime() || t > new Date(leaf.validTo).getTime()) return refuse("the attestation was logged outside its certificate's validity");
  return { ok: true, identity: { repository, workflow: san, run: extensionText(der, '1.3.6.1.4.1.57264.1.21'), issuer }, log_index: String(entry.logIndex || '') };
}

/** The sha512 hex of a Subresource Integrity string `sha512-<base64>`, or null for any other form. */
function integrityHex(integrity) {
  if (typeof integrity !== 'string' || !integrity.startsWith('sha512-')) return null;
  const buf = Buffer.from(integrity.slice('sha512-'.length), 'base64');
  return buf.length === 64 ? buf.toString('hex') : null;
}

module.exports = { verifyProvenance, extensionText, derOid, sanUri, chainsToRoots, TRUSTED, ROOTS, PROVENANCE, integrityHex };
