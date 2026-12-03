// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/all.js
 *
 * Runs every suite, each in its own child process (each suite calls
 * process.exit, so they can't share one). Aggregates pass/fail and exits
 * non-zero if any suite failed. This is the single entry `npm test` uses, and
 * the one `npm run coverage` wraps with c8.
 */

const path = require('path');
const { execFileSync } = require('child_process');

const SUITES = ['run.js', 'trail.js', 'trail-json.js', 'sentinel.js', 'unit.js', 'hooks.js', 'transcript.js', 'agents.js', 'cursor.js', 'redact.js', 'demo.js', 'stats.js', 'feedback.js', 'vcs-evidence.js', 'laws.js', 'laws-lock.js', 'turn-boundaries.js', 'secure.js', 'claim-corpus.js', 'leopard-check.js', 'spec.js', 'canonical.js', 'chain.js', 'session-log.js', 'verify.js', 'redact-intake.js', 'paths.js', 'adapter-events-v0.js', 'adapter-claude-code.js', 'adapter-law-gate.js', 'header.js', 'strip.js', 'mono.js', 'mutation-gate.js', 'mg-tree.js', 'intake-engine.js', 'intake-router.js', 'test-counts.js', 'package-lock.js', 'outside-tripwire.js', 'completeness.js', 'runner-claims.js', 'intake-server.js', 'intake-send.js', 'overlap.js', 'retention.js', 'receipts.js', 'prompts.js', 'test-command.js', 'leak-check.js', 'turbo.js', 'launch-agent.js', 'intake-sentinel.js', 'gate-marks.js', 'tamper.js', 'gate-from-marks.js', 'trail-marks.js', 'replay.js', 'settle.js', 'group.js', 'odu.js', 'baseline.js', 'net.js', 'attribute.js', 'attribute-overlap.js', 'confidence.js', 'claims.js', 'conflicts.js', 'opon-live.js', 'closeout.js', 'intake-restart.js', 'crash.js', 'scale.js', 'no-network.js', 'judge.js', 'judge-live.js', 'verify-verdict.js', 'report.js', 'feedback-verdicts.js', 'judge-swap.js', 'agent-look.js', 'tamper-log.js', 'intake-stop.js', 'law-gate-odu.js', 'status-hooks.js', 'start-thread.js', 'smoke-hooks.js', 'intake-windows.js', 'graph3d.js', 'graph2d.js', 'trail-page.js', 'weakened.js', 'trailer.js', 'claims-block.js', 'license-files.js', 'judge-switch.js', 'watch-extra.js', 'watch-rows.js', 'watch-proof.js', 'watch-skipped.js', 'watch-standalone.js', 'follow.js', 'joint-coverage.js', 'updates-log.js', 'peer-busy.js', 'intake-defaults.js', 'starter.js', 'uninstall.js', 'update.js', 'update-auto.js', 'intake-update.js', 'install-routes.js', 'intake-keep.js', 'claims-block-engine.js', 'docs-surfaces.js', 'dashboard.js', 'version.js', 'release-workflow.js', 'verify-odu.js', 'verify-fresh.js', 'compat-shapes.js', 'upgrade-install.js', 'relevance.js', 'grading-compare.js', 'upgrade-notes.js', 'support.js', 'upgrade-proof.js', 'acceptance.js'];

let failed = 0;
for (const suite of SUITES) {
  try {
    const out = execFileSync('node', [path.join(__dirname, suite)], { encoding: 'utf8' });
    process.stdout.write(out);
  } catch (err) {
    if (err.stdout) process.stdout.write(err.stdout);
    if (err.stderr) process.stderr.write(err.stderr);
    failed++;
  }
}

console.log(`\n=== ${SUITES.length - failed}/${SUITES.length} suites passed ===`);
process.exit(failed ? 1 : 0);
