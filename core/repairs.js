'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { getCacheCandidates, zoomRunning } = require('./diagnostics');
const exec = promisify(execFile);
const { Journal, moveNoReplace, removeSnapshotFolder } = require('./recovery');
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
function hasSymlinkInParents(p) {
  let cursor = path.resolve(path.dirname(p));
  while (cursor !== path.dirname(cursor)) {
    try { if (fs.lstatSync(cursor).isSymbolicLink()) return true; } catch { return true; }
    cursor = path.dirname(cursor);
  }
  return false;
}
function eligibleCachePaths() {
  return getCacheCandidates().filter(p => {
    try { const s = fs.lstatSync(p); return s.isDirectory() && !s.isSymbolicLink() && !hasSymlinkInParents(p); } catch { return false; }
  });
}
function preview(action) {
  if (action === 'cache') {
    const paths = eligibleCachePaths();
    return { action, count: paths.length, targets: paths.map(p => path.basename(p)), title: 'Backup & refresh Zoom cache', detail: 'Move only recognised temporary cache folders into a private recovery location. Saved credentials, recordings, contacts and Zoom settings will not be touched. Zoom must be closed.' };
  }
  if (action === 'dns') return { action, count: 1, targets: [], title: 'Refresh system DNS cache', detail: 'Ask the operating system to refresh cached DNS lookups. This does not modify DNS servers, VPN, firewall or proxy settings. Some macOS versions may require administrator permission.' };
  throw new Error('Unknown repair action');
}
async function backupCache(baseDir, { isRunning = () => zoomRunning() } = {}) {
  if (await isRunning()) throw new Error('Close Zoom completely before refreshing its cache.');
  const items = eligibleCachePaths();
  if (!items.length) throw new Error('No safe, eligible Zoom caches were found.');
  const id = crypto.randomUUID(); const at = new Date().toISOString(); const label = 'Zoom cache refresh';
  const backupRoot = path.join(baseDir, 'recovery', id);
  // The manifest is on disk before anything moves, and lists each item before it moves.
  const journal = new Journal(backupRoot, { id, type: 'cache', at, label });
  const moved = [];
  try {
    for (let i = 0; i < items.length; i++) {
      const src = items[i];
      if (await isRunning()) throw new Error('Zoom started during cache maintenance; reverting changes.');
      if (!eligibleCachePaths().includes(src)) continue;
      const dest = path.join(backupRoot, String(i).padStart(2, '0'));
      journal.intend({ from: src, to: dest });
      moveNoReplace(src, dest);
      moved.push({ from: src, to: dest });
    }
  } catch (e) {
    // Roll back immediately if the operation was not fully successful, never over newer data.
    const stuck = [];
    for (const item of moved.reverse()) { try { moveNoReplace(item.to, item.from); } catch { stuck.push(item); } }
    if (stuck.length) { journal.keep(stuck); throw new Error(`Cache backup failed: ${e.message}. ${stuck.length} item(s) stay in recovery snapshot ${id.slice(0, 8)}; restore it from Recovery.`); }
    journal.discard();
    throw new Error(`Cache backup failed: ${e.message}. Rollback complete.`);
  }
  if (!moved.length) { journal.discard(); throw new Error('No eligible cache remained to move.'); }
  journal.finish(moved);
  return { id, type: 'cache', at, label, moved, restored: false };
}
async function restoreCache(backup, baseDir, { isRunning = () => zoomRunning() } = {}) {
  if (await isRunning()) throw new Error('Close Zoom before restoring its cache.');
  if (!backup || typeof backup.id !== 'string' || !/^[0-9a-f-]{36}$/.test(backup.id)) throw new Error('Invalid recovery record.');
  const root = path.resolve(baseDir, 'recovery', backup.id);
  const known = new Set(getCacheCandidates().map(p => path.resolve(p)));
  const items = backup.moved || [];
  if (!Array.isArray(items) || !items.length) throw new Error('This snapshot does not contain restorable items.');
  const validated = [];
  // Validate ALL targets before moving anything, preventing partial restores due to collisions.
  for (const item of items) {
    const source = path.resolve(item.to);
    const target = path.resolve(item.from);
    if (!known.has(target) || !source.startsWith(root + path.sep)) throw new Error('Recovery record failed path validation.');
    if (!exists(source)) throw new Error('One or more backup items are missing; no changes made.');
    if (fs.lstatSync(source).isSymbolicLink() || hasSymlinkInParents(source) || hasSymlinkInParents(target)) throw new Error('Unsafe symbolic link in a recovery location.');
    if (exists(target)) throw new Error(`A new Zoom cache exists at ${target}; no existing data will be overwritten.`);
    validated.push({ source, target });
  }
  const restored = [];
  try {
    for (const item of validated) {
      if (await isRunning()) throw new Error('Zoom reopened during recovery.');
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      // Atomic: fails instead of replacing anything Zoom created since the check above.
      moveNoReplace(item.source, item.target);
      restored.push(item);
    }
  } catch (error) {
    const failures = [];
    for (const item of restored.reverse()) {
      try { moveNoReplace(item.target, item.source); } catch (e) { failures.push(e.message); }
    }
    throw new Error(`Recovery stopped: ${error.message}. ${failures.length ? `Partial rollback; inspect ${root}.` : 'Rollback complete.'}`);
  }
  removeSnapshotFolder(root);
  return { restored: restored.map(x => x.target) };
}
async function flushDns() {
  const platform = process.platform;
  let commands;
  if (platform === 'win32') commands = [['ipconfig.exe', ['/flushdns']]];
  else if (platform === 'darwin') commands = [['/usr/bin/dscacheutil', ['-flushcache']], ['/usr/bin/killall', ['-HUP', 'mDNSResponder']]];
  else throw new Error('DNS refresh is available only on macOS and Windows.');
  const results = [];
  for (const [file, args] of commands) {
    try {
      await exec(file, args, { timeout: 7000, windowsHide: true }); results.push({ command: path.basename(file), ok: true });
    } catch (err) { results.push({ command: path.basename(file), ok: false, detail: err.code || err.message }); }
  }
  if (results.some(x => !x.ok)) throw new Error('DNS refresh was incomplete. Check administrator permissions or retry manually; no network settings were changed.');
  return { refreshed: true, results };
}
module.exports = { preview, backupCache, restoreCache, flushDns, eligibleCachePaths };
