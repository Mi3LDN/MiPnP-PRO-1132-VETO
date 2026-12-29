#!/usr/bin/env node
'use strict';
// Standalone, dependency-free diagnostic runner. No Electron or npm installation needed.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { Store } = require('./core/store');
const { resolveStateRoot } = require('./core/paths');
const { AutonomousEngine } = require('./core/engine');
const { networkPreflight, mediaPermissions } = require('./core/environment');
const { redact } = require('./core/report');

function statusLabel(status) {
  return ({ running: 'WORK', passed: 'PASS', warning: 'WARN', failed: 'FAIL', skipped: 'SKIP', deferred: 'HOLD' })[status] || status.toUpperCase();
}

const useColour = process.stdout.isTTY && !process.env.NO_COLOR;
const { ansiBanner } = require('./core/ansi-logo');
const ansi = (code, s) => useColour ? `\x1b[${code}m${s}\x1b[0m` : s;
const C = {
  silver: s => ansi('1;38;2;236;238;242', s),
  gold: s => ansi('1;38;2;253;191;15', s),
  green: s => ansi('1;38;2;88;213;133', s),
  amber: s => ansi('1;38;2;253;191;15', s),
  red: s => ansi('1;38;2;255;107;117', s),
  dim: s => ansi('2', s)
};
const statusColour = st => ({ passed: C.green, warning: C.amber, deferred: C.amber, failed: C.red, skipped: C.dim })[st] || (s => s);
const readinessColour = n => n === 100 ? C.green : n >= 75 ? C.amber : C.red;

const args = new Set(process.argv.slice(2));
const jsonMode = args.has('--json');
const quietMode = args.has('--quiet') || jsonMode;
const showHelp = args.has('--help') || args.has('-h');

function exitCodeForOutcome(outcome) {
  if (outcome === 'Ready') return 0;
  if (outcome === 'Incomplete' || outcome === 'Cancelled') return 1;
  return 2; // Needs attention / Deferred (actionable for MDM/fleet scripts)
}

async function run() {
  if (showHelp) {
    console.log([
      `MiPnP+ PRO 1132 VETO v${require('./package.json').version} — Read-Only CLI Diagnostic Runner`,
      '',
      'Usage: node cli.js [options]',
      '  --json          Output redacted diagnostic report JSON to stdout',
      '  --quiet         Suppress live per-task progress lines',
      '  --open-report   Open the generated summary PDF when finished',
      '  -h, --help      Show this help message',
      '',
      'Exit codes:',
      '  0  Ready (all checks passed)',
      '  2  Needs attention or Deferred (actionable findings)',
      '  1  Incomplete, cancelled, or runtime error'
    ].join('\n'));
    return;
  }

  const root = resolveStateRoot();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const store = new Store(root);
  const safeStore = {
    get: () => ({
      ...store.get(),
      maintenanceConsent: false,
      automaticSafeMaintenance: false,
      automaticZoomUpdates: false,
      advancedResetEnabled: false,
      startZoomAfterCare: false,
      closeZoomFirst: false
    }),
    record: item => store.record(item)
  };
  const engine = new AutonomousEngine(root, safeStore, { networkPreflight, mediaPermissions });
  if (!quietMode) {
    console.log('\n' + ansiBanner({ colour: useColour, columns: process.stdout.columns || 80, version: require('./package.json').version }));
    console.log('\n  ' + C.silver('READ-ONLY DIAGNOSTIC RUN (QUICK PREFLIGHT)'));
    console.log('==============================================\n');
    engine.on('event', e => {
      if (e.status === 'running') return;
      console.log(`${C.dim(new Date(e.timestamp_utc).toLocaleTimeString().padEnd(12))} ${statusColour(e.status)(statusLabel(e.status).padEnd(5))} ${e.task_label.padEnd(37)} ${redact(e.detail).slice(0, 110)}`);
    });
  }
  const result = await engine.run({ profile: 'quick' });
  const pdf = engine.reports.exportFile(result.run_id, 'pdf');

  if (jsonMode) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = exitCodeForOutcome(result.outcome);
    return;
  }

  const checks = Array.isArray(result.checks) ? result.checks : [];
  const checkColour = st => ({ pass: C.green, warn: C.amber, fail: C.red, info: C.silver })[st] || C.dim;
  const checkTag = st => ({ pass: '[PASS]', warn: '[WARN]', fail: '[FAIL]', info: '[INFO]' })[st] || '[----]';
  const passed = checks.filter(c => c.status === 'pass').length;
  const warned = checks.filter(c => c.status === 'warn').length;
  const failed = checks.filter(c => c.status === 'fail').length;
  console.log('\n' + C.gold('═══ MiPnP+ PRO 1132 VETO · COLOUR-CODED SUMMARY REPORT ═══'));
  const rs = result.readiness_score;
  console.log(` OUTCOME:   ${(result.outcome === 'Ready' ? C.green : result.outcome === 'Incomplete' ? C.red : C.amber)(result.outcome)}  |  READINESS: ${rs === null || rs === undefined ? '—' : readinessColour(rs)(rs + '/100')}`);
  console.log(` CHECKS:    ${C.green(passed + ' pass')} · ${C.amber(warned + ' warn')} · ${C.red(failed + ' fail')} (${checks.length} total)`);
  if (result.network_quality?.latency_ms != null) {
    console.log(` NETWORK:   latency ${result.network_quality.latency_ms} ms · jitter ${result.network_quality.jitter_ms ?? 'n/a'} ms · download ${result.network_quality.download_mbps ?? 'n/a'} Mbps`);
  }
  if (result.triage?.primaryDiagnosis) {
    const sev = result.triage.primaryDiagnosis.severity;
    const tc = sev === 'ok' ? C.green : sev === 'critical' ? C.red : C.amber;
    console.log(` DIAGNOSIS: ${tc(result.triage.primaryDiagnosis.title)}`);
    console.log(` 1132 NOTE: ${result.triage.error1132Assessment}`);
  }
  if (checks.length) {
    console.log('\n ' + C.gold('CHECK BREAKDOWN'));
    for (const c of checks) {
      console.log(`  ${checkColour(c.status)(checkTag(c.status))} ${C.silver(String(c.name || c.id).padEnd(24))} ${redact(c.detail || '').slice(0, 90)}`);
    }
  }
  console.log(`\n RUN ID:    ${result.run_id}`);
  console.log(` PDF:       ${pdf}`);
  console.log(C.dim('══════════════════════════════════════════════════════════\n'));
  if (args.has('--open-report')) {
    const opener = process.platform === 'darwin' ? ['open', [pdf]]
      : process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', '"' + pdf + '"']]
      : ['xdg-open', [pdf]];
    try { const proc = spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' }); proc.unref(); }
    catch { console.log('Open the PDF path above to review the report.'); }
  }
  process.exitCode = exitCodeForOutcome(result.outcome);
}

if (require.main === module) {
  run().catch(e => { console.error('Diagnostic runner failed:', e.message); process.exitCode = 1; });
}

module.exports = { exitCodeForOutcome, statusLabel };
