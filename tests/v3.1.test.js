'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../core/store');
const { inspectNetwork } = require('../core/environment');
const { redact } = require('../core/report');
const { pruneOldInstallers } = require('../core/zoom-update');
const { CheckRegistry, RepairRegistry, ACTION_IDS } = require('../core/registry');
const { clockSkewCheck } = require('../core/media-probes');
const { analyzeReport } = require('../core/triage');
const { check } = require('../core/check-model');
const { AutonomousEngine } = require('../core/engine');
const { exitCodeForOutcome } = require('../cli');
const uiHelpers = require('../renderer/modules/ui-helpers');
const triageRenderer = require('../renderer/modules/triage-renderer');
const i18n = require('../core/i18n');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-v31-'));

test('v3.1: safe-by-default Store uses standard profile, opt-in deep reset, and validates windowBounds', () => {
  const dir = tmp();
  try {
    const store = new Store(dir);
    const s = store.get();
    assert.equal(s.recoveryProfile, 'standard');
    assert.equal(s.advancedResetEnabled, false);
    assert.equal(s.settingsVersion, 5);
    assert.equal(s.windowBounds, null);

    const updated = store.patch({ windowBounds: { x: 100.4, y: 80.7, width: 1200, height: 820 } });
    assert.deepEqual(updated.windowBounds, { x: 100, y: 81, width: 1200, height: 820 });

    // Invalid bounds must be ignored
    const rejected = store.patch({ windowBounds: { x: 0, y: 0, width: 100, height: 100 } });
    assert.deepEqual(rejected.windowBounds, { x: 100, y: 81, width: 1200, height: 820 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.1: inspectNetwork ignores macOS link-local utun interfaces and recognizes Windows Wi-Fi & VPNs', () => {
  const macTypical = inspectNetwork({
    en0: [{ address: '192.168.1.42', family: 'IPv4', internal: false }],
    utun0: [{ address: 'fe80::1234:5678:abcd:ef01', family: 'IPv6', internal: false }],
    utun1: [{ address: 'fe80::2222:3333:4444:5555', family: 'IPv6', internal: false }],
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }]
  });
  assert.equal(macTypical.physicalActive, true);
  assert.equal(macTypical.vpnDetected, false);

  const winWifiAndTailscale = inspectNetwork({
    'Wi-Fi': [{ address: '10.0.0.12', family: 'IPv4', internal: false }],
    Tailscale: [{ address: '100.64.0.5', family: 'IPv4', internal: false }]
  });
  assert.equal(winWifiAndTailscale.physicalActive, true);
  assert.equal(winWifiAndTailscale.vpnDetected, true);
});

test('v3.1: redact() strips IPv6 addresses while preserving ISO timestamps and four-part Zoom versions', () => {
  const input = '2026-12-28T21:30:00Z Zoom 6.3.5.1234 peer 2001:0db8:85a3:0000:0000:8a2e:0370:7334 and fe80::1a2b:3c4d';
  const out = redact(input);
  assert.match(out, /2026-12-28T21:30:00Z/);
  assert.match(out, /Zoom 6\.3\.5\.1234/);
  assert.doesNotMatch(out, /2001:0db8/);
  assert.doesNotMatch(out, /fe80::1a2b/);
  assert.match(out, /\[IP REDACTED\]/);
});

test('v3.1: pruneOldInstallers removes stale Zoom installers and preserves the active file', () => {
  const dir = tmp();
  try {
    const oldPkg = path.join(dir, 'Zoom-6.1.0-arm64.pkg');
    const keepPkg = path.join(dir, 'Zoom-6.3.5-arm64.pkg');
    const unrelated = path.join(dir, 'notes.txt');
    fs.writeFileSync(oldPkg, 'old');
    fs.writeFileSync(keepPkg, 'new');
    fs.writeFileSync(unrelated, 'keep');

    const removed = pruneOldInstallers(dir, keepPkg);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(oldPkg), false);
    assert.equal(fs.existsSync(keepPkg), true);
    assert.equal(fs.existsSync(unrelated), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.1: CheckRegistry isolates plugin errors, enforces timeouts, and honors AbortSignal', async () => {
  const reg = new CheckRegistry();
  reg.register({ id: 'boom', name: 'Boom', parallel: true, run: async () => { throw new Error('probe exploded'); } });
  reg.register({ id: 'slow', name: 'Slow', parallel: true, timeoutMs: 30, run: () => new Promise(r => setTimeout(() => r(check('slow', 'Slow', 'pass', 'ok')), 500)) });
  reg.register({ id: 'good', name: 'Good', parallel: true, run: async () => check('good', 'Good', 'pass', 'ok') });

  const results = await reg.runAll({ concurrency: 3 });
  assert.equal(results.length, 3);
  assert.equal(results.find(c => c.id === 'good').status, 'pass');
  assert.equal(results.find(c => c.id === 'boom').status, 'warn');
  assert.match(results.find(c => c.id === 'slow').detail, /timed out/i);

  const ac = new AbortController();
  ac.abort();
  const aborted = await reg.runAll({ signal: ac.signal });
  assert.equal(aborted.length, 0);

  const repairs = new RepairRegistry();
  repairs.register({ id: ACTION_IDS.DNS_FLUSH, run: async () => ({ refreshed: true }) });
  assert.equal(repairs.has(ACTION_IDS.DNS_FLUSH), true);
  assert.deepEqual(await repairs.execute(ACTION_IDS.DNS_FLUSH), { refreshed: true });
});

test('v3.1: clockSkewCheck infers severe clock drift from TLS CERT_NOT_YET_VALID / CERT_HAS_EXPIRED when HTTPS fails', async () => {
  const res = await clockSkewCheck({ fetchDate: async () => null, tlsReason: 'CERT_NOT_YET_VALID' });
  assert.equal(res.status, 'fail');
  assert.match(res.detail, /CERT_NOT_YET_VALID/);
  assert.equal(res.meta.inferred_from_tls, 'CERT_NOT_YET_VALID');
});

test('v3.1: triage correlates historical regressions, ranks weighted root causes, and elevates repeated clean Error 1132 runs', () => {
  const regressed = analyzeReport(
    {
      run_id: 'run-now',
      readiness_score: 72,
      network_quality: { latency_ms: 240 },
      checks: [check('dns', 'DNS', 'pass', 'ok'), check('memory', 'RAM', 'warn', 'Low RAM')],
      zoom: { installed: true, update: { status: 'current' } }
    },
    {
      history: [
        { run_id: 'r1', finished_at: '2026-12-27T10:00:00Z', outcome: 'Ready', readiness_score: 100, network_quality: { latency_ms: 40 } },
        { run_id: 'r2', finished_at: '2026-12-26T10:00:00Z', outcome: 'Ready', readiness_score: 98, network_quality: { latency_ms: 45 } }
      ]
    }
  );
  assert.ok(regressed.correlations.some(c => c.id === 'readiness_regression'));
  assert.ok(regressed.correlations.some(c => c.id === 'latency_spike_regression'));
  assert.equal(regressed.trend.baselineScore, 99);

  const repeatedClean = analyzeReport(
    {
      run_id: 'run-clean-3',
      readiness_score: 100,
      checks: [check('dns', 'DNS', 'pass', 'ok'), check('secure', 'TLS', 'pass', 'ok')],
      zoom: { installed: true, update: { status: 'current' } }
    },
    {
      history: [
        { run_id: 'c1', finished_at: '2026-12-27T10:00:00Z', outcome: 'Ready', readiness_score: 100 },
        { run_id: 'c2', finished_at: '2026-12-26T10:00:00Z', outcome: 'Ready', readiness_score: 100 }
      ]
    }
  );
  assert.equal(repeatedClean.primaryDiagnosis.id, 'device_ready');
  assert.equal(repeatedClean.trend.consecutiveCleanRuns, 2);
  assert.match(repeatedClean.error1132Assessment, /3 consecutive runs/);
});

test('v3.1: AutonomousEngine propagates AbortSignal on cancel() and reuses detectZoom context in scan()', async () => {
  const dir = tmp();
  try {
    const store = new Store(dir);
    let detectCalls = 0;
    let receivedZoom = null;
    let receivedSignal = null;
    const zoom = { installed: true, version: '6.3.5', running: false, count: 1, update: { status: 'current', currentVersion: '6.3.5', latestVersion: '6.3.5' } };
    const engine = new AutonomousEngine(dir, store, {
      osSummary: () => ({ os: 'TestOS', arch: 'x64' }),
      detectZoom: async () => { detectCalls++; return zoom; },
      zoomRunning: async () => false,
      eligibleCachePaths: () => [],
      networkPreflight: async () => ({ status: 'passed', detail: 'ok', data: {} }),
      mediaPermissions: async () => ({ status: 'skipped', detail: 'ok' }),
      scan: async (cb, opts) => {
        receivedZoom = opts?.existingZoom;
        receivedSignal = opts?.signal;
        const list = [check('install', 'Zoom', 'pass', 'ok'), check('dns', 'DNS', 'pass', 'ok')];
        for (const c of list) await cb(c);
        return { checks: list, zoom };
      }
    });
    const result = await engine.run({ profile: 'quick' });
    assert.equal(detectCalls, 1);
    assert.equal(receivedZoom, zoom);
    assert.ok(receivedSignal && typeof receivedSignal.aborted === 'boolean');
    assert.equal(result.outcome, 'Ready');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.1: CLI exitCodeForOutcome and modular UI/triage renderers work cleanly', () => {
  assert.equal(exitCodeForOutcome('Ready'), 0);
  assert.equal(exitCodeForOutcome('Needs attention'), 2);
  assert.equal(exitCodeForOutcome('Deferred'), 2);
  assert.equal(exitCodeForOutcome('Incomplete'), 1);
  assert.equal(exitCodeForOutcome('Cancelled'), 1);

  assert.equal(uiHelpers.formatBytes(15 * 1024 * 1024), '15.0 MB');
  assert.match(uiHelpers.formatDownloadProgress({ status: 'downloading', version: '6.3.5', pct: 42, received: 50 * 1024 * 1024, total: 120 * 1024 * 1024 }), /42%/);

  const L = i18n.translator(null);
  const html = triageRenderer.renderTriageHtml({
    primaryDiagnosis: { id: 'device_ready', i18n_key: 'triage.device_ready', title: 'All Ready', summary: 'Healthy', severity: 'ok', confidence: 'high' },
    trend: { baselineScore: 98, consecutiveCleanRuns: 2, regressionCount: 0 },
    error1132Assessment: 'Clean machine.',
    actionPlan: [{ id: 'a1', title: 'Copy summary', actionType: 'copy', actionTarget: 'support' }]
  }, L);
  assert.match(html, /Baseline 98\/100/);
  assert.match(html, /All Ready/);
  assert.match(html, /Copy summary/);
});
