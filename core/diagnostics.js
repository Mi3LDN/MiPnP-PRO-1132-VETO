'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dns = require('node:dns').promises;
const tls = require('node:tls');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { checkZoomUpdate } = require('./zoom-update');
const { meetingHealthChecks } = require('./system-health');
const { OFFICIAL } = require('./links');
const { clockSkewCheck, tlsIssuerCheck, udpMediaProbe } = require('./media-probes');

const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const home = os.homedir();
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };

function check(id, name, status, detail, recommendation = '', category = 'system', meta = undefined) {
  const out = { id, name, status, detail, recommendation, category, testedAt: new Date().toISOString() };
  if (meta) out.meta = meta;
  return out;
}

function getZoomInstallCandidates(platform = process.platform, env = process.env, userHome = os.homedir()) {
  if (platform === 'darwin') {
    return [
      '/Applications/zoom.us.app',
      '/Applications/Zoom Workplace.app',
      path.join(userHome, 'Applications/zoom.us.app'),
      path.join(userHome, 'Applications/Zoom Workplace.app')
    ];
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(userHome, 'AppData', 'Roaming');
    const local = env.LOCALAPPDATA || path.join(userHome, 'AppData', 'Local');
    return [
      path.join(appData, 'Zoom', 'bin', 'Zoom.exe'),
      path.join(local, 'Zoom', 'bin', 'Zoom.exe'),
      path.join(env.ProgramFiles || 'C:\\Program Files', 'Zoom', 'bin', 'Zoom.exe'),
      path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Zoom', 'bin', 'Zoom.exe')
    ];
  }
  return ['/usr/bin/zoom', '/opt/zoom/zoom'];
}

function getCacheCandidates(platform = process.platform, env = process.env, userHome = os.homedir()) {
  const base = platform === 'darwin'
    ? path.join(userHome, 'Library', 'Application Support', 'zoom.us')
    : platform === 'win32'
      ? path.join(env.APPDATA || path.join(userHome, 'AppData', 'Roaming'), 'Zoom')
      : path.join(userHome, '.zoom');
  // Strict allowlist: never target configuration, saved credentials, sessions or meeting recordings.
  const rel = [
    'data/Cache', 'data/Code Cache', 'data/GPUCache',
    'data/webview/Cache', 'data/webview/Code Cache', 'data/webview/GPUCache',
    'Cache', 'GPUCache'
  ];
  return rel.map(r => path.join(base, ...r.split('/')));
}

async function command(file, args, timeout = 2500) {
  try {
    const r = await execFileAsync(file, args, { timeout, windowsHide: true, maxBuffer: 1024 * 256 });
    return (r.stdout || '').trim();
  } catch { return ''; }
}

async function zoomVersion(appPath) {
  if (!appPath) return '';
  if (isMac) {
    const plist = path.join(appPath, 'Contents', 'Info.plist');
    if (!exists(plist)) return '';
    const short = await command('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist]);
    const build = await command('/usr/bin/plutil', ['-extract', 'CFBundleVersion', 'raw', '-o', '-', plist]);
    return short && build && /^\d+$/.test(build) && !short.endsWith(`.${build}`) ? `${short}.${build}` : short;
  }
  if (isWindows) {
    const literal = appPath.replace(/'/g, "''");
    const raw = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$v=(Get-Item -LiteralPath '${literal}').VersionInfo; [Console]::Out.WriteLine(($v.ProductVersion+'|'+$v.FileVersion))`]);
    const versions = raw.split('|').map(value => (value.match(/\d+(?:\.\d+){2,3}/) || [])[0]).filter(Boolean);
    return versions.find(value => value.split('.').length >= 4) || versions[0] || '';
  }
  return '';
}

// Never treat a failed process query as proof that Zoom is closed. Error = busy.
async function processQuery(file, args) {
  try {
    const result = await execFileAsync(file, args, { timeout: 4500, windowsHide: true, maxBuffer: 1024 * 256 });
    return { ok: true, output: String(result.stdout || '') };
  } catch (error) {
    if ((file.endsWith('pgrep')) && (error.code === 1 || error.code === '1')) return { ok: true, output: '' };
    return { ok: false, output: '', reason: error.code || error.message };
  }
}

const WINDOWS_ZOOM_PROCESSES = /"(?:Zoom|ZoomWebviewHost|zTscoder|CptHost)\.exe"/i;

async function zoomRunning(platform = process.platform, query = processQuery) {
  if (platform === 'darwin') {
    const results = await Promise.all([
      query('/usr/bin/pgrep', ['-x', 'zoom.us']),
      query('/usr/bin/pgrep', ['-x', 'Zoom'])
    ]);
    return results.some(r => !r.ok || Boolean(r.output.trim()));
  }
  if (platform === 'win32') {
    const result = await query('tasklist.exe', ['/FO', 'CSV', '/NH']);
    return !result.ok || WINDOWS_ZOOM_PROCESSES.test(result.output);
  }
  const result = await query('pgrep', ['-x', 'zoom']);
  return !result.ok || Boolean(result.output.trim());
}

async function detectZoom() {
  const paths = getZoomInstallCandidates().filter(exists);
  if (!paths.length && isMac) {
    const indexed = await command('/usr/bin/mdfind', ['kMDItemCFBundleIdentifier == "us.zoom.xos"'], 4500);
    for (const line of indexed.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 25)) {
      if (!/\.app$/i.test(line) || !exists(path.join(line, 'Contents', 'Info.plist'))) continue;
      const id = await command('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(line, 'Contents', 'Info.plist')]);
      if (id === 'us.zoom.xos') paths.push(line);
    }
  }
  const appPath = paths[0] || '';
  return { installed: !!appPath, path: appPath, count: paths.length, version: await zoomVersion(appPath), running: await zoomRunning() };
}

function tlsProbe(hostname, timeout = 4500) {
  return new Promise(resolve => {
    let done = false;
    const finish = (ok, reason = '') => { if (done) return; done = true; socket.destroy(); resolve({ ok, reason }); };
    const socket = tls.connect({ host: hostname, port: 443, servername: hostname, rejectUnauthorized: true, timeout }, () => {
      finish(socket.authorized, socket.authorized ? 'Secure TLS connection established.' : 'Certificate could not be verified.');
    });
    socket.on('timeout', () => finish(false, 'Connection timed out.'));
    socket.on('error', e => finish(false, e.code || 'Connection failed.'));
  });
}

/** Parses macOS vm_stat output to calculate true available memory (free + inactive + speculative + purgeable). */
function parseMacVmStat(output) {
  const text = String(output || '');
  const pageMatch = text.match(/page size of (\d+) bytes/i);
  const pageSize = pageMatch ? Number(pageMatch[1]) : 4096;
  const readPages = label => {
    const m = text.match(new RegExp(`${label}:\\s+(\\d+)\\.`, 'i'));
    return m ? Number(m[1]) : 0;
  };
  const pages = readPages('Pages free') + readPages('Pages inactive') + readPages('Pages speculative') + readPages('Pages purgeable');
  if (!Number.isFinite(pages) || pages <= 0) return null;
  return (pages * pageSize) / (1024 ** 3);
}

function memoryCheck({ platform = process.platform, readVmStat = null } = {}) {
  const total = os.totalmem() / (1024 ** 3);
  if (platform === 'darwin') {
    try {
      const raw = readVmStat ? readVmStat() : execFileSync('/usr/bin/vm_stat', [], { timeout: 1500, encoding: 'utf8' });
      const available = parseMacVmStat(raw);
      if (available !== null) return { total, free: Math.min(total, available), method: 'vm_stat' };
    } catch { /* fall back to os.freemem */ }
  }
  const free = os.freemem() / (1024 ** 3);
  return { total, free, method: 'os.freemem' };
}

function diskCheck() {
  try {
    const s = fs.statfsSync(home);
    return { free: (s.bavail * s.bsize) / (1024 ** 3), total: (s.blocks * s.bsize) / (1024 ** 3) };
  } catch { return null; }
}

const MAC_NAMES = { 11: 'Big Sur', 12: 'Monterey', 13: 'Ventura', 14: 'Sonoma', 15: 'Sequoia', 26: 'Tahoe' };
function productVersion(platform = process.platform, release = os.release(), readMac = null) {
  if (platform === 'darwin') {
    let version = null;
    try { version = (readMac ? readMac() : execFileSync('/usr/bin/sw_vers', ['-productVersion'], { timeout: 1500, encoding: 'utf8' })).trim(); }
    catch { /* fall back to kernel mapping */ }
    if (!/^\d+(\.\d+)*$/.test(version || '')) {
      const [maj, min] = String(release).split('.').map(Number);
      const major = maj >= 25 ? maj + 1 : maj - 9;
      version = Number.isFinite(major) && major > 10 ? `${major}.${Number.isFinite(min) ? min : 0}` : String(release);
    }
    const name = MAC_NAMES[Number(version.split('.')[0])];
    return { name: 'macOS', version, label: `macOS ${version}${name ? ` ${name}` : ''}` };
  }
  if (platform === 'win32') {
    const build = Number(String(release).split('.')[2]);
    const name = Number.isFinite(build) && build >= 22000 ? 'Windows 11' : 'Windows 10';
    return { name: 'Windows', version: String(release), label: `${name} (build ${Number.isFinite(build) ? build : release})` };
  }
  return { name: os.type(), version: String(release), label: `${os.type()} ${release}` };
}

function processorLabel(cpus = os.cpus(), arch = process.arch) {
  const model = String(cpus[0]?.model || 'Unknown processor')
    .replace(/\((R|TM)\)/gi, '')
    .replace(/\s+CPU\b/i, '')
    .replace(/\s+@.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const archName = arch === 'arm64' ? 'ARM64' : arch === 'x64' ? 'x64' : arch;
  return `${model}, ${archName}, ${cpus.length} cores`;
}

let cachedProduct = null;
function osSummary() {
  cachedProduct ||= productVersion();
  return {
    platform: process.platform,
    arch: process.arch,
    os: cachedProduct.label,
    os_name: cachedProduct.name,
    os_version: cachedProduct.version,
    kernel: `${os.type()} ${os.release()}`,
    device: os.cpus()[0]?.model || 'Unknown CPU',
    processor: processorLabel(),
    cores: os.cpus().length,
    memoryGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
    appVersion: require('../package.json').version
  };
}

const TOTAL_EXPECTED_CHECKS = 20;

async function scan(onCheck = () => {}) {
  const checks = [];
  const emit = async item => { checks.push(item); await onCheck(item, checks.length, TOTAL_EXPECTED_CHECKS); };

  // Phase 1: Parallel independent local & network probes
  const [zoom, dnsResult, primary, support, healthItems] = await Promise.all([
    detectZoom(),
    Promise.race([dns.lookup('zoom.us'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4200))]).catch(() => null),
    tlsProbe('zoom.us'),
    tlsProbe('support.zoom.com'),
    meetingHealthChecks()
  ]);

  await emit(check('install', 'Zoom installation', zoom.installed ? 'pass' : 'warn', zoom.installed ? `Zoom detected${zoom.version ? ` · version ${zoom.version}` : ''}.` : 'No supported Zoom desktop installation found.', zoom.installed ? 'MiPnP+ PRO 1132 VETO checks the current public Zoom release automatically.' : 'Install the official Zoom Workplace client.', 'zoom'));
  zoom.update = await checkZoomUpdate(zoom);
  const updateStatus = zoom.update.status === 'update-available' ? 'warn' : zoom.update.status === 'current' ? 'pass' : 'info';
  const updateDetail = zoom.update.status === 'current' ? `Zoom ${zoom.update.currentVersion} is current against Zoom’s public ${zoom.update.latestVersion} release.`
    : zoom.update.status === 'update-available' ? `Zoom ${zoom.update.currentVersion} is behind the public ${zoom.update.latestVersion} release.`
    : zoom.update.status === 'not-installed' ? 'No Zoom installation was found to check.'
    : zoom.update.detail || 'Zoom’s public release could not be verified. No version has been assumed.';
  await emit(check('zoom-update', 'Zoom version & updates', updateStatus, updateDetail, zoom.update.status === 'update-available' ? 'The official Zoom installer can be prepared automatically.' : '', 'zoom'));
  await emit(check('running', 'Zoom process', zoom.running ? 'warn' : 'pass', zoom.running ? 'Zoom is still running; repairs that need Zoom closed were skipped.' : 'Zoom is closed; repairs can run safely.', zoom.running ? 'Quit Zoom and run again.' : '', 'zoom'));

  const caches = getCacheCandidates().filter(exists);
  await emit(check('cache', 'Repairable app cache', 'pass', caches.length ? `${caches.length} known cache location(s) found. No login data or recordings selected.` : 'No eligible Zoom cache directories detected.', caches.length ? 'Optional: use Backup & Refresh Cache if Zoom is closed.' : '', 'zoom'));

  const mem = memoryCheck();
  await emit(check('memory', 'Available memory', mem.free < 1.0 ? 'warn' : 'pass', `${mem.free.toFixed(1)} GB available of ${mem.total.toFixed(1)} GB installed.`, mem.free < 1.0 ? 'Close heavy background applications before your meeting.' : '', 'system'));

  const disk = diskCheck();
  await emit(check('storage', 'Free storage', !disk ? 'info' : disk.free < 2 ? 'warn' : 'pass', disk ? `${disk.free.toFixed(1)} GB available.` : 'Storage information was not available.', disk && disk.free < 2 ? 'Free at least 2 GB before updating or recording.' : '', 'system'));

  const cpus = os.cpus().length;
  await emit(check('cpu', 'Processor capacity', cpus < 2 ? 'warn' : 'pass', `${cpus} logical processor(s) available.`, cpus < 2 ? 'Consider a device with more processing capacity for video meetings.' : '', 'system'));

  await emit(check('dns', 'Zoom DNS resolution', dnsResult ? 'pass' : 'fail', dnsResult ? 'zoom.us resolved through the system DNS resolver.' : 'Could not resolve zoom.us.', dnsResult ? '' : 'Check DNS, VPN, captive portals and network settings.', 'network'));
  await emit(check('secure', 'HTTPS/TLS connectivity', primary.ok ? 'pass' : 'fail', primary.ok ? 'Verified HTTPS/TLS connection to zoom.us.' : `Secure connection failed: ${primary.reason}`, primary.ok ? '' : 'Check firewall, proxy, system clock or VPN settings.', 'network'));
  await emit(check('support', 'Zoom support access', support.ok ? 'pass' : 'warn', support.ok ? 'Verified HTTPS/TLS connection to Zoom Support.' : `Support connection failed: ${support.reason}`, support.ok ? '' : 'You may need another network to send a Zoom support report.', 'network'));

  // Phase 2: Parallel next-gen media, clock, TLS-issuer, and network quality probes
  let network = null;
  if (primary.ok) {
    const [q, clock, issuer, udp] = await Promise.all([
      require('./network-quality').networkQuality(),
      clockSkewCheck(),
      tlsIssuerCheck(),
      udpMediaProbe()
    ]);
    network = { ...q.metrics, udp_reachable: udp.meta?.reachable ?? null, ssl_inspection: issuer.meta?.ssl_inspection ?? false, clock_skew_s: clock.meta?.skew_seconds ?? null };
    for (const c of q.checks) await emit(c);
    await emit(clock);
    await emit(issuer);
    await emit(udp);
  } else {
    for (const [id, name] of [['latency', 'Latency to Zoom'], ['jitter', 'Connection stability (jitter)'], ['bandwidth', 'Download speed to Zoom']]) {
      await emit(check(id, name, 'info', 'Not measured: secure connection to zoom.us failed.', '', 'network'));
    }
    const clock = await clockSkewCheck();
    await emit(clock);
    await emit(check('tls-issuer', 'TLS certificate integrity', 'info', 'Not measured: secure connection to zoom.us failed.', '', 'network'));
    await emit(check('media-udp', 'UDP media path (STUN)', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
  }

  for (const item of healthItems) await emit(item);
  return { checks, zoom, network, summary: osSummary(), at: new Date().toISOString() };
}

// Prevent overlapping guidance checks from double-penalizing the same low-RAM/CPU/storage condition.
const OVERLAP_PARENT = Object.freeze({ 'ram-target': 'memory', 'cpu-target': 'cpu', 'recording-space': 'storage' });

function score(checks) {
  if (!Array.isArray(checks) || !checks.length) return null;
  const impact = { pass: 0, info: 0, warn: 8, fail: 20 };
  const byId = new Map(checks.map(c => [c.id, c]));
  let deduction = 0;
  for (const item of checks) {
    const parentId = OVERLAP_PARENT[item.id];
    if (parentId && item.status === 'warn' && ['warn', 'fail'].includes(byId.get(parentId)?.status)) {
      continue; // Already penalized on the primary resource check.
    }
    deduction += impact[item.status] || 0;
  }
  return Math.max(0, 100 - deduction);
}

function supportGuidance(has1132 = true) {
  return has1132 ? [
    'Update the Zoom Workplace desktop application.',
    'Attempt to sign in again to reproduce error 1132.',
    'Select “Report to Zoom” next to the error and provide the information requested.',
    'Confirm the email report sent by Zoom, then follow Zoom’s reply.'
  ] : ['Update Zoom and repeat the diagnostics.', 'If the problem persists, contact Zoom Support with the diagnostic report.'];
}

module.exports = {
  productVersion,
  processorLabel,
  OFFICIAL,
  scan,
  score,
  detectZoom,
  getCacheCandidates,
  getZoomInstallCandidates,
  zoomRunning,
  osSummary,
  supportGuidance,
  tlsProbe,
  check,
  memoryCheck,
  parseMacVmStat,
  WINDOWS_ZOOM_PROCESSES
};
