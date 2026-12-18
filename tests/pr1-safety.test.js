'use strict';
// PR #1 review: Zoom must never be closed, or an installer trusted, on an inconclusive check.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check } = require('../core/diagnostics');
const { meetingInProgress } = require('../core/zoom-control');
const { managedZoomPolicy } = require('../core/environment');
const { windowsSubjectOk, downloadFile } = require('../core/zoom-update');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-pr1-'));
const ALL = { closeZoom: true, endMeeting: false, updates: true, cache: true, deep: true, launch: true };
function engineWith(dir, over = {}) {
  const checks = [check('install', 'Zoom', 'pass', 'ok')];
  const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
  return new AutonomousEngine(dir, new Store(dir), { osSummary: () => ({ os: 'macOS 15.6' }), detectZoom: async () => zoom, zoomRunning: async () => false,
    closeZoom: async () => ({ status: 'passed', closed: true, detail: 'closed' }), meetingInProgress: async () => ({ inMeeting: false, checked: true, evidence: [] }),
    scan: async cb => { checks.forEach(cb); return { checks, zoom }; }, eligibleCachePaths: () => [],
    networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }), deepPreview: () => ({ count: 0 }), ...over });
}

test('an unsuccessful meeting check never closes Zoom unless "End the meeting" was ticked', async () => {
  const dir = tmp(); try {
    let closed = 0;
    const over = { zoomRunning: async () => true, meetingInProgress: async () => ({ inMeeting: false, checked: false, evidence: [] }), closeZoom: async () => { closed++; return { status: 'passed', closed: true, detail: 'closed' }; } };
    const r = await engineWith(dir, over).run({ consent: ALL });
    assert.equal(closed, 0);
    assert.equal(r.tasks.find(t => t.id === 'close-zoom').status, 'deferred');
    assert.match(r.tasks.find(t => t.id === 'close-zoom').detail, /could not be checked/i);
    const r2 = await engineWith(dir, over).run({ consent: { ...ALL, endMeeting: true } });
    assert.equal(closed, 1, 'explicit consent to end the meeting still closes Zoom');
    assert.equal(r2.tasks.find(t => t.id === 'close-zoom').status, 'passed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('macOS meeting check treats only pgrep exit code 1 as "not running"', async () => {
  const noMatch = await meetingInProgress({ platform: 'darwin', run: async () => { throw Object.assign(new Error('no match'), { code: 1 }); } });
  assert.deepEqual(noMatch, { inMeeting: false, checked: true, evidence: [] });
  const timeout = await meetingInProgress({ platform: 'darwin', run: async () => { throw Object.assign(new Error('timed out'), { code: null, killed: true, signal: 'SIGTERM' }); } });
  assert.equal(timeout.checked, false);
  const missing = await meetingInProgress({ platform: 'darwin', run: async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); } });
  assert.equal(missing.checked, false);
});

test('Windows Zoom policy check fails closed when the registry cannot be read', async () => {
  const absent = await managedZoomPolicy({ platform: 'win32', run: async () => ({ stdout: '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\r\n' }) });
  assert.deepEqual([absent.managed, absent.checked], [false, true]);
  const denied = await managedZoomPolicy({ platform: 'win32', run: async () => { throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'ERROR: Access is denied.\r\n' }); } });
  assert.deepEqual([denied.managed, denied.checked], [null, false]);
  const timeout = await managedZoomPolicy({ platform: 'win32', run: async () => { throw Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' }); } });
  assert.deepEqual([timeout.managed, timeout.checked], [null, false]);
  const managed = await managedZoomPolicy({ platform: 'win32', run: async () => ({ stdout: '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Zoom\r\n' }) });
  assert.deepEqual([managed.managed, managed.checked], [true, true]);
});

test('Windows signer check reads the real O= attribute, not text inside another quoted attribute', () => {
  assert.equal(windowsSubjectOk('CN="Example Corp, O=Zoom Communications, Inc.", O="Example Corp", C=US'), false);
  assert.equal(windowsSubjectOk('CN=Example, OU="x, O=Zoom Video Communications, Inc.", O=Example, C=US'), false);
  assert.equal(windowsSubjectOk('CN="Zoom Communications, Inc.", O="Zoom Communications, Inc.", O=Evil, C=US'), false, 'two organisations');
  assert.equal(windowsSubjectOk('CN="Zoom Communications, Inc.", O="Zoom Communications, Inc.", L=San Jose, S=California, C=US'), true);
  assert.equal(windowsSubjectOk('CN="Zoom Video Communications, Inc.", O="Zoom Video Communications, Inc.", C=US\r\n'), true);
});

function fakeGet(location) {
  return (url, opts, cb) => {
    const req = new EventEmitter(); req.destroy = e => req.emit('error', e);
    setImmediate(() => cb({ statusCode: 302, headers: { location }, resume() {} }));
    return req;
  };
}
test('a malformed or untrusted installer redirect rejects the download instead of throwing', async () => {
  const dest = path.join(os.tmpdir(), 'veto-never-written.pkg');
  await assert.rejects(downloadFile('https://zoom.us/client/latest/Zoom.pkg', dest, 0, fakeGet('http://[bad')), /untrusted|invalid/i);
  await assert.rejects(downloadFile('https://zoom.us/client/latest/Zoom.pkg', dest, 0, fakeGet('https://evil.example/Zoom.pkg')), /untrusted/i);
});

test('once an installer has been opened, the rest of the recovery waits for the next run', async () => {
  const dir = tmp(); try {
    const zoom = { installed: true, version: '7.0.0', path: '/Applications/zoom.us.app', update: { status: 'update-available', currentVersion: '7.0.0', latestVersion: '7.1.0' } };
    const checks = [check('install', 'Zoom', 'pass', 'ok'), check('dns', 'DNS', 'fail', 'no')];
    let touched = 0;
    const r = await engineWith(dir, {
      detectZoom: async () => zoom, scan: async cb => { checks.forEach(cb); return { checks, zoom }; },
      prepareZoomUpdate: async () => ({ status: 'opened' }),
      eligibleCachePaths: () => ['/fake/cache'], deepPreview: () => ({ count: 1, targets: ['x'] }),
      backupCache: async () => { touched++; throw new Error('must not run'); }, backupDeepState: async () => { touched++; throw new Error('must not run'); },
      flushDns: async () => { touched++; throw new Error('must not run'); }, launchZoom: async () => { touched++; return { status: 'passed' }; }
    }).run({ consent: ALL });
    assert.equal(touched, 0);
    for (const id of ['deep-reset', 'maintenance', 'dns-remediation', 'zoom-launch']) {
      const t = r.tasks.find(x => x.id === id);
      assert.equal(t.status, 'deferred', id); assert.match(t.detail, /installer/i, id);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
