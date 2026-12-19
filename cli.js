#!/usr/bin/env node
'use strict';
// Standalone, dependency-free diagnostic runner. No Electron or npm installation needed.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { Store } = require('./core/store');
const { AutonomousEngine } = require('./core/engine');
const { networkPreflight, mediaPermissions } = require('./core/environment');
const { redact } = require('./core/report');
function stateRoot() {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'MiPnP-PRO-1132-VETO');
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'MiPnP-PRO-1132-VETO');
  return path.join(os.homedir(), '.local', 'share', 'MiPnP-PRO-1132-VETO');
}
function statusLabel(status) { return ({ running:'WORK', passed:'PASS', warning:'WARN', failed:'FAIL', skipped:'SKIP', deferred:'HOLD' })[status] || status.toUpperCase(); }
// ANSI colours (only when writing to a terminal and NO_COLOR is unset). Same palette as the app and PDF.
const useColour = process.stdout.isTTY && !process.env.NO_COLOR;
const { ansiBanner } = require('./core/ansi-logo');
const ansi = (code, s) => useColour ? `\x1b[${code}m${s}\x1b[0m` : s;
const C = { silver: s => ansi('1;38;2;236;238;242', s), gold: s => ansi('1;38;2;157;242;203', s), green: s => ansi('1;38;2;157;242;203', s), amber: s => ansi('1;38;2;255;194;102', s), red: s => ansi('1;38;2;255;92;124', s), dim: s => ansi('2', s) };
const statusColour = st => ({ passed: C.green, warning: C.amber, deferred: C.amber, failed: C.red, skipped: C.dim })[st] || (s => s);
const readinessColour = n => n === 100 ? C.green : n >= 75 ? C.amber : C.red;
async function run() {
  const root = stateRoot(); fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const store = new Store(root);
  // CLI intentionally runs diagnostics without making system changes, regardless of GUI consent state.
  const safeStore = { get: () => ({ ...store.get(), maintenanceConsent:false, automaticSafeMaintenance:false, automaticZoomUpdates:false, advancedResetEnabled:false, startZoomAfterCare:false, closeZoomFirst:false }), record: item => store.record(item) };
  const engine = new AutonomousEngine(root, safeStore, { networkPreflight, mediaPermissions });
  // The logo and wordmark in ANSI (block-art logo + "ANSI Shadow" lettering in the four accents).
  console.log('\n' + ansiBanner({ colour: useColour, columns: process.stdout.columns || 80, version: require('./package.json').version }));
  console.log('\n  ' + C.silver('READ-ONLY DIAGNOSTIC RUN'));
  console.log('==============================================\n');
  engine.on('event', e => {
    if (e.status === 'running') return;
    console.log(`${C.dim(new Date(e.timestamp_utc).toLocaleTimeString().padEnd(12))} ${statusColour(e.status)(statusLabel(e.status).padEnd(5))} ${e.task_label.padEnd(37)} ${redact(e.detail).slice(0,110)}`);
  });
  const result = await engine.run();
  const pdf = engine.reports.exportFile(result.run_id, 'pdf');
  console.log('\n----------------------------------------------');
  const rs = result.readiness_score;
  console.log(` OUTCOME: ${(result.outcome === 'Ready' ? C.green : result.outcome === 'Incomplete' ? C.red : C.amber)(result.outcome)}  |  READINESS: ${rs === null || rs === undefined ? '—' : readinessColour(rs)(rs + '/100')}`);
  console.log(` RUN ID: ${result.run_id}`);
  console.log(` PDF: ${pdf}`);
  console.log('----------------------------------------------\n');
  if (process.argv.includes('--open-report')) {
    const opener = process.platform === 'darwin' ? ['open',[pdf]] : process.platform === 'win32' ? ['cmd.exe',['/c','start','','"'+pdf+'"']] : ['xdg-open',[pdf]];
    try { const proc = spawn(opener[0],opener[1],{detached:true,stdio:'ignore'}); proc.unref(); }
    catch { console.log('Open the PDF path above to review the report.'); }
  }
  process.exitCode = result.outcome === 'Incomplete' ? 1 : 0;
}
run().catch(e => { console.error('Diagnostic runner failed:',e.message); process.exitCode = 1; });
