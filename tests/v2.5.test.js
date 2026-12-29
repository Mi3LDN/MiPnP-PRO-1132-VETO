'use strict';
// v2.5: close Zoom first, per-run prompt, honest readiness, power, OS naming, PDF and UI contracts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check, productVersion, processorLabel } = require('../core/diagnostics');
const { powerReadiness } = require('../core/system-health');
const { closeZoom, plan } = require('../core/zoom-control');
const { pdfSummary } = require('../core/summary-pdf');
const root = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-25-'));
const ALL = { closeZoom: true, updates: true, cache: true, deep: true, launch: true };

function engineWith(dir, over = {}, checkList = null) {
  const checks = checkList || [check('install', 'Zoom', 'pass', 'found'), check('dns', 'DNS', 'pass', 'ok'), check('power', 'Power', 'pass', 'AC')];
  const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
  return new AutonomousEngine(dir, new Store(dir), {
    osSummary: () => ({ os: 'macOS 15.6 Sequoia', arch: 'x64', platform: 'darwin' }), detectZoom: async () => zoom,
    zoomRunning: async () => false, closeZoom: async () => ({ status: 'passed', closed: false, detail: 'Zoom was not running.' }),
    scan: async cb => { checks.forEach(cb); return { checks, zoom }; }, eligibleCachePaths: () => [],
    networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }),
    deepPreview: () => ({ count: 0, targets: [] }), launchZoom: async () => ({ status: 'passed', detail: 'launched' }), ...over
  });
}

test('closeZoom asks Zoom to quit first and only forces it when it will not close', async () => {
  const calls = []; let alive = true;
  const r1 = await closeZoom({ platform: 'darwin', run: async (f, a) => { calls.push([f, ...a]); alive = false; }, isRunning: async () => alive, graceMs: 50, forceMs: 50, pollMs: 5 });
  assert.equal(r1.method, 'quit'); assert.equal(calls.length, 1); assert.match(calls[0].join(' '), /osascript.*quit/);
  const seen = []; let stubborn = true;
  const r2 = await closeZoom({ platform: 'win32', run: async (f, a) => { seen.push(a.join(' ')); if (a.includes('/F')) stubborn = false; }, isRunning: async () => stubborn, graceMs: 30, forceMs: 50, pollMs: 5 });
  assert.equal(r2.method, 'force'); assert.deepEqual(seen, ['/IM Zoom.exe /T', '/F /IM Zoom.exe /T', '/F /IM ZoomWebviewHost.exe /T', '/F /IM zTscoder.exe /T']);
  const r3 = await closeZoom({ platform: 'darwin', run: async () => {}, isRunning: async () => true, graceMs: 20, forceMs: 20, pollMs: 5 });
  assert.equal(r3.status, 'failed');
  const r4 = await closeZoom({ isRunning: async () => false });
  assert.equal(r4.closed, false); assert.equal(r4.status, 'passed');
});

test('every platform follows the same close sequence: graceful quit, then forced end', () => {
  for (const p of ['darwin', 'win32', 'linux']) { const s = plan(p); assert.ok(s.graceful && s.force, p); }
});

test('a user-started run closes Zoom before anything else and logs it as a change', async () => {
  const dir = tmp(); try {
    let closed = 0;
    const e = engineWith(dir, { closeZoom: async () => { closed++; return { status: 'passed', closed: true, detail: 'Zoom closed normally.' }; } });
    const r = await e.run({ consent: ALL });
    assert.equal(closed, 1);
    const ids = r.tasks.map(t => t.id); assert.equal(ids.indexOf('close-zoom'), 1, 'close-zoom runs right after discovery');
    assert.ok(r.changes.some(c => c.action === 'Zoom closed for recovery'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unticking "close Zoom" with Zoom open defers repairs instead of touching files', async () => {
  const dir = tmp(); try {
    let backups = 0;
    const e = engineWith(dir, { zoomRunning: async () => true, eligibleCachePaths: () => ['/x'], backupCache: async () => { backups++; return { id: 'x', moved: [] }; } });
    const r = await e.run({ consent: { ...ALL, closeZoom: false } });
    assert.equal(backups, 0);
    assert.equal(r.tasks.find(t => t.id === 'close-zoom').status, 'deferred');
    assert.equal(r.tasks.find(t => t.id === 'maintenance').status, 'deferred');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unticked automations are not run, and the advanced reset never falls back to a second prompt', async () => {
  const dir = tmp(); try {
    let prompted = 0, launched = 0;
    const e = engineWith(dir, { authorizeDeepReset: async () => { prompted++; return true; }, deepPreview: () => ({ count: 2, targets: ['a', 'b'] }), launchZoom: async () => { launched++; return { status: 'passed' }; } });
    const r = await e.run({ consent: { ...ALL, deep: false, launch: false } });
    assert.equal(prompted, 0); assert.equal(launched, 0);
    assert.equal(r.tasks.find(t => t.id === 'deep-reset').status, 'skipped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('readiness is 100 only when the outcome is Ready; anything outstanding lowers it', async () => {
  const dir = tmp(); try {
    const ready = await engineWith(dir).run({ consent: ALL });
    assert.equal(ready.outcome, 'Ready'); assert.equal(ready.readiness_score, 100);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dir2 = tmp(); try {
    const zoom = { installed: true, version: '7.0', update: { status: 'update-available', currentVersion: '7.0', latestVersion: '7.2.5' } };
    const r = await engineWith(dir2, { detectZoom: async () => zoom, scan: async cb => { const c = [check('install', 'Zoom', 'pass', 'ok')]; c.forEach(cb); return { checks: c, zoom }; } }).run({ consent: { ...ALL, updates: false } });
    assert.equal(r.outcome, 'Deferred'); assert.ok(r.readiness_score < 100, `got ${r.readiness_score}`);
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('workflow coverage is documentation, not a permanent deferral', async () => {
  const dir = tmp(); try {
    const r = await engineWith(dir).run({ consent: ALL });
    assert.equal(r.tasks.find(t => t.id === 'workflow-coverage').status, 'passed');
    assert.equal(r.deferred.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('desktops without a battery are on mains power and pass', () => {
  assert.equal(powerReadiness('', 'darwin').status, 'pass');
  assert.equal(powerReadiness("Now drawing from 'AC Power'\n", 'darwin').status, 'pass');
  assert.equal(powerReadiness('', 'win32').status, 'pass');
  assert.equal(powerReadiness("Now drawing from 'Battery Power'\n -InternalBattery-0 15%; discharging", 'darwin').status, 'warn');
  assert.equal(powerReadiness("Now drawing from 'AC Power'\n -InternalBattery-0 15%; charging", 'darwin').status, 'pass');
});

test('OS shows its product name and version, plus processor details', () => {
  assert.equal(productVersion('darwin', '24.6.0', () => { throw new Error('no sw_vers'); }).label, 'macOS 15.6 Sequoia');
  assert.equal(productVersion('darwin', '25.1.0', () => '26.1\n').label, 'macOS 26.1 Tahoe');
  assert.match(productVersion('win32', '10.0.22631').label, /^Windows 11/);
  assert.match(productVersion('win32', '10.0.19045').label, /^Windows 10/);
  assert.equal(processorLabel([{ model: 'Intel(R) Core(TM) i7-8700B CPU @ 3.20GHz' }, {}], 'x64'), 'Intel Core i7-8700B, x64, 2 cores');
});

test('existing installs are migrated to settingsVersion 5 with safe-by-default standard profile and opt-in deep reset', () => {
  const dir = tmp(); try {
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ automaticZoomUpdates: false, advancedResetEnabled: true, startZoomAfterCare: false, backups: [], history: [] }));
    const s = new Store(dir).get();
    assert.equal(s.autoDeviceTest, true); assert.equal(s.automaticZoomUpdates, true); assert.equal(s.automaticSafeMaintenance, true); assert.equal(s.advancedResetEnabled, false); assert.equal(s.closeZoomFirst, true); assert.equal(s.startZoomAfterCare, true); assert.equal(s.recoveryProfile, 'standard'); assert.equal(s.settingsVersion, 5);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('summary PDF is one landscape ANSI A page with a transparent logo, flat white/yellow heading and colour-coded content', () => {
  const p = pdfSummary({ run_id: 'abc', outcome: 'Ready', readiness_score: 100, started_at: '2026-12-17T10:00:00Z', finished_at: '2026-12-17T10:01:00Z', system: { os: 'macOS 15.6' },
    tasks: [{ id: 'close-zoom', label: 'Close Zoom', status: 'passed', started_at: '2026-12-17T10:00:01Z' }], checks: [check('dns', 'DNS', 'pass', 'ok')] });
  const s = p.toString('latin1');
  assert.match(s, /\/MediaBox \[0 0 792 612\]/); assert.match(s, /\/Count 1/); assert.match(s, /\/SMask \d+ 0 R/); assert.match(s, /\/ShadingType 2/);
  const content = s.match(/<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/);
  const start = s.indexOf(content[0]) + content[0].length;
  const ops = zlib.inflateSync(p.subarray(start, start + Number(content[1]))).toString('latin1');
  assert.match(ops, /1\.000 1\.000 1\.000 rg\nBT \/FB 26 Tf [^\n]*\(Summary\) Tj/); assert.match(ops, /0\.992 0\.749 0\.059 rg\nBT \/FB 26 Tf [^\n]*\(Diagnostics Report\) Tj/, 'flat logo amber heading'); assert.doesNotMatch(ops, /7 Tr \/FB 26 Tf/, 'no metallic effect on the heading'); assert.doesNotMatch(ops, /SUMMARY DIAGNOSTICS REPORT/);
  assert.doesNotMatch(ops, /\(MiPnP\+\) Tj ET q BT 7 Tr/, 'brand title is no longer repeated in the header');
  assert.match(ops, /0\.345 0\.835 0\.522 rg/, 'industrial green used for passed items');
});

test('logo assets are built from the unified emblem artwork, with transparent corners', () => {
  assert.ok(fs.statSync(path.join(root, 'assets', 'brand-source', 'MiPnP-PRO-icon-2026.png')).size > 100_000);
  const png = fs.readFileSync(path.join(root, 'assets', 'app-icon.png'));
  assert.equal(png[25], 6, 'app icon PNG has an alpha channel');
  const { decodePng } = require('../core/summary-pdf');
  const icon = decodePng(png);
  assert.equal(icon.alpha[0], 0, 'corner is transparent'); assert.ok(icon.alpha[(icon.h >> 1) * icon.w + (icon.w >> 1)] >= 250, 'centre is opaque');
  for (const f of ['logo.webp', 'report-logo.png', 'app-icon.icns', 'app-icon.ico']) assert.ok(fs.existsSync(path.join(root, 'assets', f)), f);
});

test('renderer: CSP-safe markup, start prompt, help, icon device buttons and an icon for every preflight check', () => {
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
  assert.doesNotMatch(html, /\sstyle="/, 'no inline styles (blocked by CSP)');
  for (const id of ['run-dialog', 'help-button', 'help-dialog', 'os-name', 'os-cpu', 'meter', 'sum-system', 'sum-zoom', 'sum-exec']) assert.ok(html.includes(`id="${id}"`), id);
  for (const id of ['test-camera', 'test-mic', 'test-speaker']) assert.match(html, new RegExp(`id="${id}" class="device-btn"`));
  for (const s of ['st-pass', 'st-fail', 'os-darwin', 'os-win32']) assert.ok(html.includes(`<symbol id="${s}"`), s);
  const cellList = js.match(/const CELLS\s*=\s*\[([\s\S]*?)\];/)[1];
  const cells = [...cellList.matchAll(/\['([a-z-]+)',\s*'[^']+'\]/g)].map(m => m[1]);
  assert.ok(cells.length >= 20);
  for (const c of cells) assert.ok(html.includes(`<symbol id="i-${c}"`), `icon for ${c}`);
  assert.match(js, /n >= 100 \? 'pass' : n >= 75 \? 'warn' : 'fail'/, 'ring and bar colour thresholds');
  assert.doesNotMatch(html, /<em>|font-style:\s*italic/);
});
