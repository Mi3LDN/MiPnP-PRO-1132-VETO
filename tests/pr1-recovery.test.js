'use strict';
// PR #1 review: recovery snapshots survive interruptions and never overwrite newer Zoom data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { check } = require('../core/diagnostics');
const { moveNoReplace, discoverSnapshots, MANIFEST } = require('../core/recovery');
const { OperationLock } = require('../core/lock');
const { backupCache, restoreCache } = require('../core/repairs');
const { backupDeepState } = require('../core/advanced');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-pr1r-'));

function withHome(fn) {
  return async () => {
    const home = tmp(); const old = process.env.HOME; process.env.HOME = home;
    try { await fn(home); } finally { process.env.HOME = old; fs.rmSync(home, { recursive: true, force: true }); }
  };
}
const caches = home => ['Cache', 'GPUCache'].map(n => path.join(home, '.zoom', n));
function makeCaches(home) { for (const c of caches(home)) { fs.mkdirSync(c, { recursive: true }); fs.writeFileSync(path.join(c, 'blob'), 'x'); } }

test('moveNoReplace never replaces something already at the destination', () => {
  const d = tmp(); try {
    fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a'), '1');
    fs.mkdirSync(path.join(d, 'emptyDest'));
    assert.throws(() => moveNoReplace(path.join(d, 'src'), path.join(d, 'emptyDest')));
    assert.ok(fs.existsSync(path.join(d, 'src', 'a')), 'source kept');
    fs.writeFileSync(path.join(d, 'f1'), 'old'); fs.writeFileSync(path.join(d, 'f2'), 'new');
    assert.throws(() => moveNoReplace(path.join(d, 'f1'), path.join(d, 'f2')));
    assert.equal(fs.readFileSync(path.join(d, 'f2'), 'utf8'), 'new');
    assert.equal(fs.readFileSync(path.join(d, 'f1'), 'utf8'), 'old');
    moveNoReplace(path.join(d, 'src'), path.join(d, 'moved')); assert.ok(fs.existsSync(path.join(d, 'moved', 'a')));
    moveNoReplace(path.join(d, 'f1'), path.join(d, 'f3')); assert.equal(fs.readFileSync(path.join(d, 'f3'), 'utf8'), 'old'); assert.ok(!fs.existsSync(path.join(d, 'f1')));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the cache snapshot is written to disk before and during the moves, and found again after a restart', withHome(async home => {
  makeCaches(home); const base = path.join(home, 'userData');
  let calls = 0, seenMidway = null;
  const isRunning = async () => {
    calls++;
    if (calls === 3) seenMidway = discoverSnapshots(base); // after the first folder moved, before the second
    return false;
  };
  const record = await backupCache(base, { isRunning });
  assert.equal(seenMidway.length, 1, 'an interrupted run is still recoverable');
  assert.equal(seenMidway[0].moved.length, 1); assert.equal(seenMidway[0].interrupted, true);
  const found = discoverSnapshots(base);
  assert.equal(found.length, 1); assert.equal(found[0].id, record.id); assert.equal(found[0].moved.length, 2); assert.equal(found[0].interrupted, false);
  // Saving the record failed earlier (e.g. disk full): a fresh start lists it anyway, once.
  const store = new Store(base);
  assert.equal(store.syncSnapshots(found), 1); assert.equal(store.syncSnapshots(found), 0);
  assert.equal(new Store(base).get().backups.length, 1);
}));

test('restore refuses to replace a cache folder created while it was waiting, and keeps the snapshot', withHome(async home => {
  makeCaches(home); const base = path.join(home, 'userData');
  const record = await backupCache(base, { isRunning: async () => false });
  const [first] = caches(home);
  let created = false;
  const isRunning = async () => { if (!created) { created = true; } else if (!fs.existsSync(first)) fs.mkdirSync(first); return false; };
  await assert.rejects(restoreCache(record, base, { isRunning }), /Recovery stopped/);
  assert.equal(fs.readdirSync(first).length, 0, 'the new empty folder was not replaced');
  for (const item of record.moved) assert.ok(fs.existsSync(item.to), 'backup intact after rollback');
  assert.equal(discoverSnapshots(base).length, 1);
}));

test('a completed restore removes the snapshot from disk so it is not listed again', withHome(async home => {
  makeCaches(home); const base = path.join(home, 'userData');
  const record = await backupCache(base, { isRunning: async () => false });
  const r = await restoreCache(record, base, { isRunning: async () => false });
  assert.equal(r.restored.length, 2);
  for (const c of caches(home)) assert.ok(fs.existsSync(path.join(c, 'blob')));
  assert.deepEqual(discoverSnapshots(base), []);
}));

test('advanced reset journals its moves the same way', withHome(async home => {
  const lib = path.join(home, 'Library'); fs.mkdirSync(path.join(lib, 'Preferences'), { recursive: true });
  fs.writeFileSync(path.join(lib, 'Preferences', 'us.zoom.xos.plist'), 'p');
  const base = path.join(home, 'userData');
  const rec = await backupDeepState(base, { platform: 'darwin', userHome: home, isRunning: async () => false });
  const found = discoverSnapshots(base);
  assert.equal(found.length, 1); assert.equal(found[0].id, rec.id); assert.equal(found[0].type, 'deep');
}));

test('fresh stores never share recovery records', () => {
  const a = tmp(), b = tmp(); try {
    new Store(a).addBackup({ id: '00000000-0000-4000-8000-000000000000', moved: [] });
    assert.deepEqual(new Store(b).get().backups, []);
    assert.deepEqual(new Store(b).get().history, []);
  } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); }
});

function engineWith(dir, over = {}) {
  const checks = [check('install', 'Zoom', 'pass', 'ok')];
  const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
  return new AutonomousEngine(dir, new Store(dir), { osSummary: () => ({ os: 'Test' }), detectZoom: async () => zoom, zoomRunning: async () => false,
    closeZoom: async () => ({ status: 'passed', closed: false, detail: 'not running' }), meetingInProgress: async () => ({ inMeeting: false, checked: true, evidence: [] }),
    scan: async cb => { checks.forEach(cb); return { checks, zoom }; }, eligibleCachePaths: () => [],
    networkPreflight: async () => ({ status: 'passed', detail: 'ok' }), mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }), deepPreview: () => ({ count: 0 }), ...over });
}

test('runs, repairs and restores share one lock', async () => {
  const dir = tmp(); try {
    const lock = new OperationLock();
    const release = lock.acquire('A repair');
    await assert.rejects(engineWith(dir, { lock }).run(), /A repair is already in progress/);
    release();
    let inside = null;
    const e = engineWith(dir, { lock, networkPreflight: async () => { inside = (() => { try { lock.acquire('A restore'); return 'acquired'; } catch (err) { return err.message; } })(); return { status: 'passed', detail: 'ok' }; } });
    await e.run();
    assert.match(inside, /already in progress/);
    assert.doesNotThrow(() => lock.acquire('A restore')(), 'released after the run');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a report that cannot be started never leaves the engine locked', async () => {
  const dir = tmp(); try {
    const e = engineWith(dir);
    const realStart = e.reports.start.bind(e.reports); let fail = true;
    e.reports.start = r => { if (fail) { fail = false; throw new Error('disk full'); } return realStart(r); };
    await assert.rejects(e.run(), /disk full/);
    assert.equal(e.active, false);
    const r = await e.run();
    assert.ok(r.outcome);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a snapshot that cannot be added to the list is reported, not lost', async () => {
  const dir = tmp(); try {
    const e = engineWith(dir, { eligibleCachePaths: () => ['/fake'], backupCache: async () => ({ id: '11111111-1111-4111-8111-111111111111', moved: [{ from: '/a', to: '/b' }] }) });
    e.store.addBackup = () => { throw new Error('disk full'); };
    const r = await e.run({ consent: { closeZoom: true, endMeeting: false, updates: false, cache: true, deep: false, launch: false } });
    assert.equal(r.tasks.find(t => t.id === 'maintenance').status, 'warning');
    assert.ok(r.deferred.some(d => /next time the app starts/.test(d)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
