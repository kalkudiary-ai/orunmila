// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KALKU DIGITAL SOLUTIONS LIMITED
'use strict';

/**
 * test/helpers-fs-fault.js — preloaded into a child (`node -r test/helpers-fs-fault.js bin/orunmila.js ...`) to make
 * named fs calls on named paths fail as Windows makes them fail for a moment (B1f on Windows; test/intake-windows.js).
 * ORUNMILA_TEST_FS_FAULT is a JSON list of { fn, path, times, arg?, code?, syscall? }: the first `times` calls of
 * fs[fn] whose argument `arg` (0 unless given; 1 for linkSync's new path) is `path` throw an error shaped as libuv's
 * (code EPERM unless given, errno -4048, the syscall, the path); every later call, and every call on another path,
 * reaches the real function. Not a suite: test/all.js never runs it, and it ships to no user (package.json `files`).
 */

const fs = require('fs');

let faults;
try {
  faults = JSON.parse(process.env.ORUNMILA_TEST_FS_FAULT || '[]');
} catch {
  faults = [];
}

for (const f of Array.isArray(faults) ? faults : []) {
  const real = fs[f.fn];
  if (typeof real !== 'function') continue;
  const at = Number.isInteger(f.arg) ? f.arg : 0;
  let left = Number(f.times) || 0;
  fs[f.fn] = function (...args) {
    if (left > 0 && String(args[at]) === f.path) {
      left--;
      const code = f.code || 'EPERM';
      const syscall = f.syscall || (f.fn === 'linkSync' ? 'link' : f.fn === 'rmSync' ? 'unlink' : 'open');
      const e = new Error(`${code}: operation not permitted, ${syscall} '${f.path}'`);
      e.errno = -4048;
      e.code = code;
      e.syscall = syscall;
      e.path = f.path;
      throw e;
    }
    return real.apply(this, args);
  };
}
