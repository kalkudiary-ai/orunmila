// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/runtime/registry-rule.js — R3d-4 (#11, fix round 3d): the one rule for which address an update may come from,
 * shared by the fetch (src/runtime/registry.js, SEC6, LD415) and `orunmila install --registry` (SEC7), so the install
 * refuses at once what the update would refuse later (and silently, for the daily check). No network code here: the
 * install path never loads registry.js (test/no-network.js).
 *
 *   LOOPBACK               the hosts an http address may name: a local mirror, which never leaves this machine
 *   httpRefusal(url) ->    null when the address may be asked (https anywhere, http on loopback); else the words why not
 */

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function httpRefusal(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return `not an address: ${url}`;
  }
  if (u.protocol === 'https:') return null;
  if (u.protocol !== 'http:') return `not an http or https address: ${url}`;
  // SEC6b: URL.hostname keeps an IPv6 literal's brackets (`[::1]`), which the set holds without them.
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return LOOPBACK.has(host) ? null : `refusing to fetch an update over http from ${u.host}: an update must come over https (only a local mirror on 127.0.0.1, ::1 or localhost may use http)`;
}

module.exports = { LOOPBACK, httpRefusal };
