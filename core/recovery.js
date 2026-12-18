'use strict';
/** Recovery snapshots that survive interruptions.
 *
 *  Every snapshot folder (recovery/<id> or advanced-recovery/<id>) holds a manifest.json that is written
 *  BEFORE the first item is moved and updated before each move. If the app quits, crashes or cannot save
 *  its state file, the snapshot is still on disk and discoverSnapshots() finds it on the next start.
 *  Items whose backup copy does not exist (the move never happened) are left out when it is read back. */
const fs = require('node:fs');
const path = require('node:path');
const MANIFEST = 'manifest.json';
const KINDS = { recovery: 'cache', 'advanced-recovery': 'deep' };
const validId = id => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);

function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

class Journal {
  constructor(root, meta) {
    this.root = root; this.file = path.join(root, MANIFEST);
    this.data = { ...meta, moved: [], complete: false };
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.write();
  }
  write() { writeJsonAtomic(this.file, this.data); }
  /** Record an item before moving it, so a crash mid-move is still recoverable. */
  intend(item) { this.data.moved.push({ from: item.from, to: item.to }); this.write(); }
  /** Keep only the items that are really in the snapshot (after a partial rollback). */
  keep(items) { this.data.moved = items.map(i => ({ from: i.from, to: i.to })); this.write(); }
  finish(moved) { this.data.moved = moved.map(i => ({ from: i.from, to: i.to })); this.data.complete = true; this.write(); }
  /** Nothing is left in the snapshot: remove it entirely. */
  discard() { removeSnapshotFolder(this.root); }
}

function removeSnapshotFolder(root) {
  try { fs.rmSync(path.join(root, MANIFEST), { force: true }); } catch { /* best effort */ }
  try { fs.rmdirSync(root); } catch { /* not empty: leave it for inspection */ }
}

/** Move src to dest, failing (EEXIST / ENOTEMPTY) rather than replacing anything already at dest. */
function moveNoReplace(src, dest, platform = process.platform) {
  const st = fs.lstatSync(src);
  if (st.isDirectory()) {
    if (platform === 'win32') {
      // Windows never replaces an existing directory on rename; the check gives a clearer error.
      if (fs.existsSync(dest)) throw Object.assign(new Error(`${dest} already exists`), { code: 'EEXIST' });
      fs.renameSync(src, dest); return;
    }
    // POSIX rename() can replace an empty directory. Claim the name first (mkdir fails if anything is there);
    // the rename can then only replace our own empty claim, and fails if anything was written into it.
    fs.mkdirSync(dest);
    try { fs.renameSync(src, dest); } catch (error) { try { fs.rmdirSync(dest); } catch { /* not ours to remove */ } throw error; }
    return;
  }
  // Files: a hard link fails with EEXIST if dest exists, on every platform.
  try { fs.linkSync(src, dest); }
  catch (error) {
    if (error.code === 'EEXIST') throw error;
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL); // file systems without hard links
  }
  fs.unlinkSync(src);
}

/** Every snapshot on disk, including ones whose record was never saved. */
function discoverSnapshots(baseDir) {
  const found = [];
  for (const [folder, type] of Object.entries(KINDS)) {
    const dir = path.join(baseDir, folder);
    let ids = [];
    try { ids = fs.readdirSync(dir); } catch { continue; }
    for (const id of ids) {
      if (!validId(id)) continue;
      const root = path.join(dir, id);
      let data;
      try { data = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), 'utf8')); } catch { continue; }
      if (!data || data.id !== id || !Array.isArray(data.moved)) continue;
      const inside = p => path.resolve(String(p)).startsWith(path.resolve(root) + path.sep);
      const moved = data.moved.filter(i => i && typeof i.from === 'string' && typeof i.to === 'string' && inside(i.to) && fs.existsSync(i.to));
      if (!moved.length) continue;
      found.push({ id, type, at: data.at || null, label: data.label || (type === 'deep' ? 'Advanced Zoom local-state reset' : 'Zoom cache refresh'), moved, interrupted: data.complete !== true });
    }
  }
  return found;
}

module.exports = { MANIFEST, Journal, moveNoReplace, discoverSnapshots, removeSnapshotFolder, writeJsonAtomic };
