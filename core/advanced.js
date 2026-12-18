'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { zoomRunning, getCacheCandidates } = require('./diagnostics');
const { Journal, moveNoReplace, removeSnapshotFolder } = require('./recovery');
const valid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
function deepStateCandidates(platform = process.platform, userHome = os.homedir(), env = process.env) {
  if (platform === 'darwin') {
    const library = path.join(userHome, 'Library');
    const dir = path.join(library, 'Logs');
    let logs = [];
    try { logs = fs.readdirSync(dir).filter(n => /^zoom\.us\.log(?:\..*)?$/.test(n)).map(n => path.join(dir, n)); } catch {}
    return [
      path.join(library, 'Application Support', 'zoom.us'),
      path.join(library, 'Caches', 'us.zoom.xos'),
      path.join(library, 'Preferences', 'us.zoom.xos.plist'),
      path.join(library, 'Saved Application State', 'us.zoom.xos.savedState'),
      ...logs
    ];
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(userHome, 'AppData', 'Roaming');
    const local = env.LOCALAPPDATA || path.join(userHome, 'AppData', 'Local');
    return [path.join(appData, 'Zoom', 'Zoom.ini'), path.join(appData, 'Zoom', 'logs'), path.join(local, 'Zoom', 'CrashDumps')];
  }
  return [];
}
function isAllowlistedStatePath(candidate, platform = process.platform, userHome = os.homedir(), env = process.env) {
  const resolved = path.resolve(candidate);
  if (platform === 'darwin') {
    const logdir = path.join(userHome, 'Library', 'Logs');
    if (path.dirname(resolved) === path.resolve(logdir) && /^zoom\.us\.log(?:\..*)?$/.test(path.basename(resolved))) return true;
  }
  return deepStateCandidates(platform, userHome, env).some(p => path.resolve(p) === resolved);
}
function safeSource(source, targets) {
  const normalized = path.resolve(source);
  if (!targets.some(p => path.resolve(p) === normalized)) return false;
  try {
    const st = fs.lstatSync(normalized);
    if (st.isSymbolicLink() || !(st.isDirectory() || st.isFile())) return false;
    let parent = path.dirname(normalized);
    while (parent !== path.dirname(parent)) {
      if (fs.lstatSync(parent).isSymbolicLink()) return false;
      parent = path.dirname(parent);
    }
    return true;
  } catch { return false; }
}
function deepPreview() {
  const targets = deepStateCandidates().filter(p => safeSource(p, deepStateCandidates()));
  return { action: 'deep', title: 'Advanced Zoom settings & logs reset', count: targets.length, targets: targets.map(p => path.basename(p)), detail: 'On macOS this includes Zoom Application Support data, cache, preferences, saved state and matching logs. This can sign you out and reset local settings. The existing data is moved into a local restricted-access backup, not securely wiped. It does not change Zoom account restrictions. Requires native confirmation and Zoom must be fully closed.' };
}
async function backupDeepState(baseDir, { platform = process.platform, userHome = os.homedir(), env = process.env, isRunning = () => zoomRunning() } = {}) {
  if (await isRunning()) throw new Error('Zoom is running; do not reset app state during or near a meeting.');
  const allow = deepStateCandidates(platform, userHome, env); const items = allow.filter(p => safeSource(p, allow));
  if (!items.length) throw new Error('No eligible advanced-state files found. Nothing was changed.');
  const id = crypto.randomUUID(); const at = new Date().toISOString(); const label = 'Advanced Zoom local-state reset';
  const root = path.join(baseDir, 'advanced-recovery', id);
  // The manifest is on disk before anything moves, and lists each item before it moves.
  const journal = new Journal(root, { id, type: 'deep', at, label }); const moved = [];
  try {
    for (const source of items) {
      if (await isRunning()) throw new Error('Zoom started during maintenance; reverting changes.');
      if (!safeSource(source, allow)) throw new Error('Selected file changed or became a symlink; aborting.');
      const dest = path.join(root, String(moved.length).padStart(3, '0'));
      journal.intend({ from: source, to: dest });
      moveNoReplace(source, dest); moved.push({ from: source, to: dest });
    }
  } catch (e) {
    const stuck = [];
    for (const item of [...moved].reverse()) { try { moveNoReplace(item.to, item.from); } catch { stuck.push(item); } }
    if (stuck.length) { journal.keep(stuck); throw new Error(`Advanced reset aborted: ${e.message}. ${stuck.length} item(s) stay in recovery snapshot ${id.slice(0, 8)}; restore it from Recovery.`); }
    journal.discard();
    throw new Error(`Advanced reset aborted: ${e.message}. Rollback complete.`);
  }
  journal.finish(moved);
  return { id, type: 'deep', at, label, moved };
}
async function restoreDeepState(record, baseDir, { platform = process.platform, userHome = os.homedir(), env = process.env, isRunning = () => zoomRunning() } = {}) {
  if (await isRunning()) throw new Error('Quit Zoom before restoring settings.');
  if (!record || !valid(record.id) || record.type !== 'deep') throw new Error('Invalid advanced recovery snapshot.');
  const root = path.resolve(baseDir, 'advanced-recovery', record.id);
  const items = record.moved || [];
  if (!Array.isArray(items) || !items.length) throw new Error('This snapshot does not contain restorable items.');
  const hasLinkedParent = p => { let c = path.dirname(p); while (c !== path.dirname(c)) { try { if (fs.lstatSync(c).isSymbolicLink()) return true; } catch { /* parent may not exist yet */ } c = path.dirname(c); } return false; };
  const validated = [];
  // Validate every item before moving anything, so a collision never causes a partial restore.
  for (const item of items) {
    const src = path.resolve(String(item?.to)); const dest = path.resolve(String(item?.from));
    if (!isAllowlistedStatePath(dest, platform, userHome, env) || !src.startsWith(root + path.sep) || !fs.existsSync(src)) throw new Error('Recovery record failed validation.');
    if (fs.lstatSync(src).isSymbolicLink() || hasLinkedParent(src) || hasLinkedParent(dest)) throw new Error('Unsafe symbolic link in a recovery location.');
    if (fs.existsSync(dest)) throw new Error('New Zoom preferences already exist. Restoration will not overwrite newer data.');
    validated.push({ src, dest });
  }
  const restored = [];
  try {
    for (const item of validated) {
      if (await isRunning()) throw new Error('Zoom reopened during recovery.');
      fs.mkdirSync(path.dirname(item.dest), { recursive: true, mode: 0o700 });
      // Atomic: fails instead of replacing anything Zoom created since the check above.
      moveNoReplace(item.src, item.dest); restored.push(item);
    }
  } catch (error) {
    const failures = [];
    for (const item of [...restored].reverse()) { try { moveNoReplace(item.dest, item.src); } catch (e) { failures.push(e.message); } }
    throw new Error(`Recovery stopped: ${error.message}. ${failures.length ? `Partial rollback; inspect ${root}.` : 'Rollback complete; snapshot kept.'}`);
  }
  removeSnapshotFolder(root);
  return { restored: restored.map(x => x.dest) };
}
module.exports = { deepStateCandidates, isAllowlistedStatePath, deepPreview, backupDeepState, restoreDeepState, safeSource };
