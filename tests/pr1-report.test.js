'use strict';
// PR #1 review: reports say exactly what happened.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check } = require('../core/diagnostics');
const { sanitized } = require('../core/report');
const { pdfSummary } = require('../core/summary-pdf');
const { download, networkQuality } = require('../core/network-quality');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-pr1p-'));
const ALL = { closeZoom: true, endMeeting: true, updates: true, cache: true, deep: true, launch: true };

function pdfText(buf) {
  const s = buf.toString('latin1'); let out = ''; let m; const re = /stream\r?\n([\s\S]*?)endstream/g;
  while ((m = re.exec(s))) { try { out += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* image data */ } }
  return [...out.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map(x => x[1]).join(' ');
}
function engineWith(dir, over = {}) {
  const checks = over.checks || [check('install', 'Zoom', 'pass', 'ok')];
  const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
  return new AutonomousEngine(dir, new Store(dir), { osSummary: () => ({ os: 'Test' }), detectZoom: async () => zoom, zoomRunning: async () => false,
    closeZoom: async () => ({ status: 'passed', closed: false, detail: 'not running' }), meetingInProgress: async () => ({ inMeeting: false, checked: true, evidence: [] }),
    scan: async cb => { checks.forEach(cb); return { checks, zoom }; }, eligibleCachePaths: () => [],
    networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }), deepPreview: () => ({ count: 0 }), ...over });
}

test('credentials are fully redacted and the field name is kept', () => {
  assert.equal(sanitized('Authorization: Bearer abc123'), 'Authorization=[REDACTED]');
  assert.equal(sanitized('token=abc123 next'), 'token=[REDACTED] next');
  assert.equal(sanitized('password: hunter2'), 'password=[REDACTED]');
  assert.ok(!/abc123|hunter2|\$1/.test(sanitized('authorization: Basic abc123 / token=abc123 / password: hunter2')));
});

test('four-part Zoom versions are not mistaken for IP addresses', () => {
  const r = sanitized({ zoom: { version: '7.2.5.123', update: { currentVersion: '7.2.5.123', latestVersion: '7.2.6.124' } } });
  assert.equal(r.zoom.version, '7.2.5.123'); assert.equal(r.zoom.update.latestVersion, '7.2.6.124');
  assert.equal(sanitized('Zoom 7.2.5.123 matches verified public version 7.2.5.123.'), 'Zoom 7.2.5.123 matches verified public version 7.2.5.123.');
  assert.equal(sanitized('Zoom update available: 7.2.5.1 -> 7.2.6.124'), 'Zoom update available: 7.2.5.1 -> 7.2.6.124');
  assert.equal(sanitized('Found. Version 6.2.11.48001.'), 'Found. Version 6.2.11.48001.');
  assert.equal(sanitized('zoom.us resolved to 170.114.52.2'), 'zoom.us resolved to [IP REDACTED]');
  assert.equal(sanitized('gateway 10.0.0.1, dns 192.168.1.254'), 'gateway [IP REDACTED], dns [IP REDACTED]');
});

test('a repaired DNS problem ends Ready at 100, with no penalty counted twice', async () => {
  const dir = tmp(); try {
    let scans = 0;
    const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
    const r = await engineWith(dir, {
      zoomRunning: async () => false,
      scan: async cb => { scans++; const c = [check('install', 'Zoom', 'pass', 'ok'), check('dns', 'DNS', scans > 1 ? 'pass' : 'fail', 'x')]; c.forEach(cb); return { checks: c, zoom }; },
      flushDns: async () => ({ results: [{ command: 'test', ok: true }] })
    }).run({ consent: { ...ALL, deep: false, launch: false } });
    assert.equal(r.post_readiness_score, 100);
    assert.equal(r.outcome, 'Ready'); assert.equal(r.readiness_score, 100);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a deferred task alone keeps the outcome from being Ready', async () => {
  const dir = tmp(); try {
    const zoom = { installed: true, version: '7.2.5', path: '/x', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
    // Zoom launch is selected but no launcher exists: the task is deferred without a deferred note.
    const r = await engineWith(dir, { detectZoom: async () => zoom, scan: async cb => { const c = [check('install', 'Zoom', 'pass', 'ok')]; c.forEach(cb); return { checks: c, zoom }; } }).run({ consent: { ...ALL, cache: false, deep: false, updates: false } });
    assert.equal(r.tasks.find(t => t.id === 'zoom-launch').status, 'deferred');
    assert.equal(r.outcome, 'Deferred'); assert.ok(r.readiness_score < 100);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the readiness penalty is applied once, however often the score is finalised', () => {
  const e = engineWith(tmp());
  const report = { checks: [check('a', 'A', 'pass', 'ok')], readiness_score: 100, outcome: 'Needs attention', deferred: [], tasks: [{ id: 'x', status: 'warning' }] };
  report.readiness_score = e.readiness(report);
  const once = report.readiness_score;
  report.readiness_score = e.readiness(report);
  assert.equal(report.readiness_score, once);
  assert.equal(once, 95);
});

test('PDF says the meeting was ended when the user chose to end it, and was left open otherwise', () => {
  const base = { run_id: 'x', outcome: 'Ready', checks: [], deferred: [] };
  const ended = pdfText(pdfSummary({ ...base, meeting: { in_meeting: true, checked: true }, tasks: [{ id: 'close-zoom', status: 'passed' }], changes: [{ action: 'Zoom closed for recovery' }] }));
  assert.match(ended, /Ended at your request/); assert.doesNotMatch(ended, /left open/);
  const open = pdfText(pdfSummary({ ...base, outcome: 'Deferred', meeting: { in_meeting: true, checked: true }, tasks: [{ id: 'close-zoom', status: 'deferred' }], changes: [] }));
  assert.match(open, /In progress - left open/);
  const unknown = pdfText(pdfSummary({ ...base, outcome: 'Deferred', meeting: { in_meeting: false, checked: false }, tasks: [{ id: 'close-zoom', status: 'deferred' }], changes: [] }));
  assert.match(unknown, /Not checked - left open/);
});

test('PDF never says "No action needed" unless the result is Ready', () => {
  const r = { run_id: 'x', checks: [check('install', 'Zoom', 'pass', 'ok')], deferred: [], tasks: [{ id: 'device-tests', status: 'warning', label: 'Camera, microphone & speaker tests' }], device_tests: { speaker: { status: 'fail', detail: 'no sound' } } };
  const attention = pdfText(pdfSummary({ ...r, outcome: 'Needs attention' }));
  assert.doesNotMatch(attention, /No action needed/);
  assert.match(attention, /Review the items marked for attention/);
  const ready = pdfText(pdfSummary({ ...r, outcome: 'Ready', tasks: [], device_tests: {} }));
  assert.match(ready, /No action needed/);
});

function streamingGet({ location, total = 0, chunk = 64 * 1024 }) {
  return (url, opts, cb) => {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => {
      const res = new EventEmitter(); res.resume = () => {}; res.destroy = () => { res.destroyed = true; };
      if (location) { res.statusCode = 302; res.headers = { location }; cb(res); return; }
      res.statusCode = 206; res.headers = {}; cb(res);
      for (let sent = 0; sent < total && !res.destroyed; sent += chunk) res.emit('data', Buffer.alloc(chunk));
      if (!res.destroyed) res.emit('end');
    });
    return req;
  };
}
test('a malformed redirect in the speed test is reported as unavailable, not a crash', async () => {
  assert.equal(await download('https://zoom.us/x', { get: streamingGet({ location: 'http://[bad' }) }), null);
});
test('a very fast connection reports a lower bound instead of "could not be measured"', async () => {
  const d = await download('https://zoom.us/x', { get: streamingGet({ total: 6 * 1024 * 1024 }) });
  assert.ok(d, 'measured'); assert.equal(d.atLeast, true); assert.ok(d.mbps >= 250);
  const q = await networkQuality({ probe: async () => 20, fetcher: async () => d, samples: 2 });
  const bw = q.checks.find(c => c.id === 'bandwidth');
  assert.equal(bw.status, 'pass'); assert.match(bw.detail, /^At least \d/);
});
