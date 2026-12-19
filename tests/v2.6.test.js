'use strict';
// v2.6: meeting guard, network quality, device tests in reports, ANSI report, app update check, UI contracts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check } = require('../core/diagnostics');
const { meetingInProgress } = require('../core/zoom-control');
const { networkQuality, stats, download } = require('../core/network-quality');
const { checkAppUpdate, newer } = require('../core/app-update');
const { reportAnsi } = require('../core/report');
const root = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-26-'));
const ALL = { closeZoom: true, endMeeting: false, updates: true, cache: true, deep: true, launch: true };
function engineWith(dir, over = {}) {
  const checks = [check('install', 'Zoom', 'pass', 'ok')];
  const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
  return new AutonomousEngine(dir, new Store(dir), { osSummary: () => ({ os: 'macOS 15.6' }), detectZoom: async () => zoom, zoomRunning: async () => false,
    closeZoom: async () => ({ status: 'passed', closed: true, detail: 'closed' }), meetingInProgress: async () => ({ inMeeting: false, evidence: [] }),
    scan: async cb => { checks.forEach(cb); return { checks, zoom, network: { latency_ms: 40, jitter_ms: 5, download_mbps: 50 } }; }, eligibleCachePaths: () => [],
    networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }), deepPreview: () => ({ count: 0 }), ...over });
}

test('meeting detection looks for Zoom meeting helper processes on every platform', async () => {
  const mac = await meetingInProgress({ platform: 'darwin', run: async (f, a) => { if (a[1] === 'CptHost') return { stdout: '123' }; throw Object.assign(new Error('none'), { code: 1 }); } });
  assert.deepEqual(mac, { inMeeting: true, checked: true, evidence: ['CptHost'] });
  const win = await meetingInProgress({ platform: 'win32', run: async () => ({ stdout: '"explorer.exe","1"\r\n"aomhost64.exe","2"\r\n' }) });
  assert.equal(win.inMeeting, true); assert.deepEqual(win.evidence, ['aomhost64']);
  const none = await meetingInProgress({ platform: 'win32', run: async () => ({ stdout: '"Zoom.exe","1"\r\n' }) });
  assert.equal(none.inMeeting, false);
});

test('Zoom is left open during a meeting unless the user ticked "end the meeting"', async () => {
  const dir = tmp(); try {
    let closed = 0;
    const over = { zoomRunning: async () => true, meetingInProgress: async () => ({ inMeeting: true, evidence: ['CptHost'] }), closeZoom: async () => { closed++; return { status: 'passed', closed: true, detail: 'closed' }; } };
    const r = await engineWith(dir, over).run({ consent: ALL });
    assert.equal(closed, 0); assert.equal(r.tasks.find(t => t.id === 'close-zoom').status, 'deferred'); assert.equal(r.meeting.in_meeting, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dir2 = tmp(); try {
    let closed = 0;
    const over = { zoomRunning: async () => closed === 0, meetingInProgress: async () => ({ inMeeting: true, evidence: ['CptHost'] }), closeZoom: async () => { closed++; return { status: 'passed', closed: true, detail: 'closed' }; } };
    await engineWith(dir2, over).run({ consent: { ...ALL, endMeeting: true } });
    assert.equal(closed, 1);
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('network quality grades latency, jitter and download speed against Zoom guidance', async () => {
  assert.deepEqual(stats([40, 50, 45, 60, 42]), { median: 45, jitter: 12, samples: 5 });
  const good = await networkQuality({ probe: async () => 40, fetcher: async () => ({ mbps: 80 }) });
  assert.deepEqual(good.checks.map(c => c.status), ['pass', 'pass', 'pass']); assert.equal(good.metrics.download_mbps, 80);
  let n = 0; const shaky = await networkQuality({ probe: async () => [100, 220, 90, 260, 110][n++], fetcher: async () => ({ mbps: 1.2 }) });
  assert.equal(shaky.checks.find(c => c.id === 'jitter').status, 'fail'); assert.equal(shaky.checks.find(c => c.id === 'bandwidth').status, 'fail');
  const offline = await networkQuality({ probe: async () => null, fetcher: async () => null });
  assert.equal(offline.checks.find(c => c.id === 'latency').status, 'fail');
});

test('throughput test only ever downloads from Zoom over HTTPS', async () => {
  let called = 0; const get = () => { called++; return { on() {} }; };
  assert.equal(await download('https://example.com/x', { get }), null);
  assert.equal(await download('http://zoom.us/x', { get }), null);
  assert.equal(called, 0);
});

test('device test results are stored and appear in the next report', async () => {
  const dir = tmp(); try {
    const e = engineWith(dir); e.store.setDeviceTest('camera', 'pass', '1280x720'); e.store.setDeviceTest('speaker', 'fail', 'Tone not heard');
    assert.throws(() => e.store.setDeviceTest('keyboard', 'pass', 'x'));
    const r = await e.run({ consent: ALL });
    assert.equal(r.device_tests.camera.status, 'pass'); assert.equal(r.tasks.find(t => t.id === 'device-tests').status, 'warning');
    const folder = e.reports.folder(r.run_id);
    assert.match(fs.readFileSync(path.join(folder, 'summary.txt'), 'utf8'), /Device tests: camera OK \| microphone not tested \| speaker problem/);
    assert.match(fs.readFileSync(path.join(folder, 'summary.txt'), 'utf8'), /Network to Zoom: latency 40 ms \| jitter 5 ms \| download 50 Mbps/);
    const ansi = fs.readFileSync(path.join(folder, 'summary.ansi'), 'utf8');
    assert.match(ansi, /\x1b\[1;38;2;236;238;242mMiPnP\+ \x1b\[1;38;2;162;107;255mPRO/); assert.match(ansi, /\x1b\[38;2;157;242;203mPASSED/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('app update check compares versions, is off until configured, and only links to GitHub', async () => {
  assert.equal(newer('2.10.0', '2.9.9'), true); assert.equal(newer('v2.6.0', '2.6.0'), false);
  assert.equal((await checkAppUpdate({ repo: '' })).status, 'not-configured');
  const r = await checkAppUpdate({ repo: 'acme/mipnp', current: '2.6.0', fetchJson: async () => ({ tag_name: 'v2.7.0', html_url: 'https://github.com/acme/mipnp/releases/tag/v2.7.0' }) });
  assert.equal(r.status, 'available'); assert.equal(r.latest, '2.7.0');
  const bad = await checkAppUpdate({ repo: 'acme/mipnp', current: '2.6.0', fetchJson: async () => ({ tag_name: 'v9', html_url: 'https://evil.example/x' }) });
  assert.equal(bad.status, 'unavailable');
});

test('UI: single-colour start buttons, spinner state, live feed, ANSI console, blue help and grey settings', () => {
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
  assert.match(html, /id="run-button"[^>]*/); assert.match(html, /class="primary start-btn glow" id="run-button"/); assert.match(html, /class="primary start-btn glow" value="start" id="run-confirm"/);
  assert.match(html, /<symbol id="play"[^>]*><path[^>]*fill="currentColor"/); assert.match(html, /<symbol id="spinner"/);
  assert.match(js, /Recovery in Progress\.\.\./); assert.match(js, /liveFeed\(/);
  // v2.8 flat matte theme: cyan-to-purple help button, flat grey settings button, no glow effects; loading checks pulse through the accents.
  assert.match(css, /\.help-btn\{background:linear-gradient\(135deg,var\(--cyan\),var\(--purple\)\)/); assert.match(css, /\.settings-btn\{background:var\(--surface-2\)/);
  assert.match(css, /@keyframes loading/); assert.doesNotMatch(css, /@keyframes start-glow/);
  assert.match(js, /\[ \$\{tag\} \]/, 'console uses terminal-style status tags');
  assert.doesNotMatch(html, /class="sep">\//, 'no slash before AUTONOMOUS RECOVERY ENGINE');
  assert.doesNotMatch(html, /\sstyle="/);
  for (const id of ['copy-support', 'export-ansi', 'meeting-warning', 'run-end-meeting', 'speaker-confirm', 'update-bar']) assert.ok(html.includes(`id="${id}"`), id);
});

test('product name: user-facing text says "MiPnP+ PRO", never a bare "MiPnP+"', () => {
  const files = ['renderer/index.html', 'renderer/app.js', 'website/index.html', 'website/privacy.html', 'website/terms.html', 'website/security.html'];
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const bare = text.match(/MiPnP\+(?!\s*PRO)(?![\w-])/g) || [];
    assert.equal(bare.length, 0, `${f}: ${bare.length} bare "MiPnP+"`);
  }
});

test('v2.7: Chromium extension ships inside both installers and as a separate download', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.build.extraResources, [{ from: 'browser-extension/chromium', to: 'chromium-extension', filter: ['**/*'] }]);
  for (const f of ['assets/fonts/**/*', 'assets/brands/**/*']) assert.ok(pkg.build.files.includes(f), f);
  assert.match(fs.readFileSync(path.join(root, 'main.js'), 'utf8'), /handler\('extension:open'/);
  assert.match(fs.readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8'), /Chromium-Extension\.zip/);
  const site = fs.readFileSync(path.join(root, 'website/index.html'), 'utf8');
  assert.equal((site.match(/Includes the Chromium extension/g) || []).length, 2);
});

test('v2.7: official platform logos are optional drop-ins with a neutral fallback', () => {
  const site = fs.readFileSync(path.join(root, 'website/index.html'), 'utf8');
  assert.ok((site.match(/data-brand="(apple|windows|chromium)"/g) || []).length >= 6);
  assert.match(fs.readFileSync(path.join(root, 'website/site.js'), 'utf8'), /img\.remove\(\)/);
  assert.match(fs.readFileSync(path.join(root, 'renderer/app.js'), 'utf8'), /assets\/brands\/\$\{name\}\.png/);
  for (const n of ['apple', 'windows', 'chromium']) for (const d of ['assets/brands', 'website/assets/brands']) assert.ok(fs.existsSync(path.join(root, d, `${n}.png`)), `${d}/${n}.png`);
  assert.ok(fs.existsSync(path.join(root, 'assets/brands/README.md')));
});
