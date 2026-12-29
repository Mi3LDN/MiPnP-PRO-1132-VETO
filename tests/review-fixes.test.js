'use strict';
// Regression tests for fixes made during the 2.4.3 review.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check } = require('../core/diagnostics');
const { macSignatureOk, windowsSubjectOk } = require('../core/zoom-update');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-243-'));

const zoomPkg = `Package "Zoom.pkg":
   Status: signed by a developer certificate issued by Apple for distribution
   Notarization: trusted by the Apple notary service
   Signed with a trusted timestamp on: 2026-11-30 10:00:00 +0000
   Certificate Chain:
    1. Developer ID Installer: Zoom Video Communications, Inc. (BJ4HAAB9B3)
       Expires: 2027-02-01 00:00:00 +0000
    2. Developer ID Certification Authority
    3. Apple Root CA`;

test('macOS installer check pins Zoom Team ID, not just the company name', () => {
  assert.equal(macSignatureOk(zoomPkg), true);
  assert.equal(macSignatureOk(zoomPkg.replace('Zoom Video Communications, Inc.', 'Zoom Communications, Inc.')), true, 'renamed company, same team');
  assert.equal(macSignatureOk(zoomPkg.replace('BJ4HAAB9B3', 'ABCDE12345')), false, 'look-alike name, other team');
  assert.equal(macSignatureOk(zoomPkg.replace('(BJ4HAAB9B3)', '(ABCDE12345) Zoom Video Communications (BJ4HAAB9B3)').replace(/\(BJ4HAAB9B3\)$/m, '(ABCDE12345)')), false);
  assert.equal(macSignatureOk('Package "Zoom.pkg":\n   Status: no signature'), false);
  assert.equal(macSignatureOk(zoomPkg.replace('Developer ID Installer', 'Developer ID Application')), false);
});

test('Windows installer check matches the Organisation field exactly and accepts both Zoom legal names', () => {
  assert.equal(windowsSubjectOk('CN="Zoom Video Communications, Inc.", O="Zoom Video Communications, Inc.", L=San Jose, S=California, C=US'), true);
  assert.equal(windowsSubjectOk('CN="Zoom Communications, Inc.", O="Zoom Communications, Inc.", L=San Jose, S=California, C=US'), true);
  assert.equal(windowsSubjectOk('CN=Evil, O="Not Zoom Video Communications, Inc. Ltd", C=US'), false);
  assert.equal(windowsSubjectOk('CN="Zoom Video Communications, Inc.", O=Evil Corp, C=US'), false);
  assert.equal(windowsSubjectOk(''), false);
});

test('standard recovery defaults are enabled safely while deep reset remains opt-in', () => {
  const root = tmp(); try {
    const s = new Store(root).get();
    for (const k of ['autoDeviceTest', 'automaticZoomUpdates', 'automaticSafeMaintenance', 'maintenanceConsent', 'startZoomAfterCare', 'closeZoomFirst']) assert.equal(s[k], true, k);
    assert.equal(s.advancedResetEnabled, false);
    assert.equal(s.recoveryProfile, 'standard');
    assert.equal(s.settingsVersion, 5);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('unattended background runs never prompt, open installers or launch Zoom', async () => {
  const root = tmp(); try {
    const store = new Store(root);
    store.patch({ automaticZoomUpdates: true, advancedResetEnabled: true, startZoomAfterCare: true });
    const checks = [check('install', 'Zoom', 'pass', 'found'), check('dns', 'DNS', 'pass', 'ok')];
    const zoom = { installed: true, version: '7.0.0', update: { status: 'update-available', currentVersion: '7.0.0', latestVersion: '7.1.0' } };
    let prompted = 0, installer = 0, launched = 0;
    const engine = new AutonomousEngine(root, store, {
      osSummary: () => ({ os: 'Test', arch: 'x64' }), detectZoom: async () => zoom, zoomRunning: async () => false,
      scan: async cb => { checks.forEach(cb); return { checks, zoom }; }, eligibleCachePaths: () => [],
      networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'passed', detail: 'ok' }),
      deepPreview: () => ({ title: 'x', detail: 'x', count: 1, targets: ['x'] }),
      authorizeDeepReset: async () => { prompted++; return false; },
      prepareZoomUpdate: async () => { installer++; return { status: 'opened' }; },
      launchZoom: async () => { launched++; return { status: 'passed' }; }
    });
    const r = await engine.run({ unattended: true });
    assert.deepEqual([prompted, installer, launched], [0, 0, 0]);
    assert.equal(r.tasks.find(t => t.id === 'update').status, 'deferred');
    assert.equal(r.tasks.find(t => t.id === 'deep-reset').status, 'deferred');
    assert.equal(r.tasks.find(t => t.id === 'zoom-launch').status, 'skipped');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('extension and app versions agree', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'browser-extension', 'chromium', 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, pkg.version);
});
