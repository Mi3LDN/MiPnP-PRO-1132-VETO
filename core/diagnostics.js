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
const { networkQuality } = require('./network-quality');
const { CheckRegistry } = require('./registry');
const { check } = require('./check-model');

const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const home = os.homedir();
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };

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

async function memoryCheckAsync({ platform = process.platform, readVmStat = null } = {}) {
  const total = os.totalmem() / (1024 ** 3);
  if (platform === 'darwin') {
    try {
      const raw = readVmStat ? await readVmStat() : await command('/usr/bin/vm_stat', [], 1500);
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

async function diskCheckAsync() {
  try {
    const s = await fs.promises.statfs(home);
    return { free: (s.bavail * s.bsize) / (1024 ** 3), total: (s.blocks * s.bsize) / (1024 ** 3) };
  } catch { return diskCheck(); }
}

async function dnsLookupWithTimeout(hostname, timeoutMs = 4200, signal = null) {
  if (signal?.aborted) return null;
  let timer = null;
  try {
    const lookup = dns.lookup(hostname);
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
    return await Promise.race([lookup, timeout]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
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

function createDefaultCheckRegistry() {
  const reg = new CheckRegistry();
  reg.register({
    id: 'zoom-local',
    name: 'Zoom installation & updates',
    category: 'zoom',
    parallel: false,
    async run(ctx) {
      const zoom = ctx.existingZoom || await detectZoom();
      ctx.zoom = zoom;
      const items = [
        check('install', 'Zoom installation', zoom.installed ? 'pass' : 'warn', zoom.installed ? `Zoom detected${zoom.version ? ` · version ${zoom.version}` : ''}.` : 'No supported Zoom desktop installation found.', zoom.installed ? 'MiPnP+ PRO 1132 VETO checks the current public Zoom release automatically.' : 'Install the official Zoom Workplace client.', 'zoom')
      ];
      zoom.update = await checkZoomUpdate(zoom);
      const updateStatus = zoom.update.status === 'update-available' ? 'warn' : zoom.update.status === 'current' ? 'pass' : 'info';
      const updateDetail = zoom.update.status === 'current' ? `Zoom ${zoom.update.currentVersion} is current against Zoom’s public ${zoom.update.latestVersion} release.`
        : zoom.update.status === 'update-available' ? `Zoom ${zoom.update.currentVersion} is behind the public ${zoom.update.latestVersion} release.`
        : zoom.update.status === 'not-installed' ? 'No Zoom installation was found to check.'
        : zoom.update.detail || 'Zoom’s public release could not be verified. No version has been assumed.';
      items.push(check('zoom-update', 'Zoom version & updates', updateStatus, updateDetail, zoom.update.status === 'update-available' ? 'The official Zoom installer can be prepared automatically.' : '', 'zoom'));
      items.push(check('running', 'Zoom process', zoom.running ? 'warn' : 'pass', zoom.running ? 'Zoom is still running; repairs that need Zoom closed were skipped.' : 'Zoom is closed; repairs can run safely.', zoom.running ? 'Quit Zoom and run again.' : '', 'zoom'));
      const caches = getCacheCandidates().filter(exists);
      items.push(check('cache', 'Repairable app cache', 'pass', caches.length ? `${caches.length} known cache location(s) found. No login data or recordings selected.` : 'No eligible Zoom cache directories detected.', caches.length ? 'Optional: use Backup & Refresh Cache if Zoom is closed.' : '', 'zoom'));
      return items;
    }
  });
  reg.register({
    id: 'resources',
    name: 'System resources',
    category: 'system',
    parallel: true,
    async run() {
      const [mem, disk] = await Promise.all([memoryCheckAsync(), diskCheckAsync()]);
      const cpus = os.cpus().length;
      return [
        check('memory', 'Available memory', mem.free < 1.0 ? 'warn' : 'pass', `${mem.free.toFixed(1)} GB available of ${mem.total.toFixed(1)} GB installed.`, mem.free < 1.0 ? 'Close heavy background applications before your meeting.' : '', 'system'),
        check('storage', 'Free storage', !disk ? 'info' : disk.free < 2 ? 'warn' : 'pass', disk ? `${disk.free.toFixed(1)} GB available.` : 'Storage information was not available.', disk && disk.free < 2 ? 'Free at least 2 GB before updating or recording.' : '', 'system'),
        check('cpu', 'Processor capacity', cpus < 2 ? 'warn' : 'pass', `${cpus} logical processor(s) available.`, cpus < 2 ? 'Consider a device with more processing capacity for video meetings.' : '', 'system')
      ];
    }
  });
  reg.register({
    id: 'connectivity',
    name: 'DNS, TLS, and media path',
    category: 'network',
    parallel: true,
    timeoutMs: 22000,
    async run(ctx) {
      const [dnsResult, primary, support] = await Promise.all([
        dnsLookupWithTimeout('zoom.us', 4200, ctx.signal),
        tlsProbe('zoom.us'),
        tlsProbe('support.zoom.com')
      ]);
      const items = [
        check('dns', 'Zoom DNS resolution', dnsResult ? 'pass' : 'fail', dnsResult ? 'zoom.us resolved through the system DNS resolver.' : 'Could not resolve zoom.us.', dnsResult ? '' : 'Check DNS, VPN, captive portals and network settings.', 'network'),
        check('secure', 'HTTPS/TLS connectivity', primary.ok ? 'pass' : 'fail', primary.ok ? 'Verified HTTPS/TLS connection to zoom.us.' : `Secure connection failed: ${primary.reason}`, primary.ok ? '' : 'Check firewall, proxy, system clock or VPN settings.', 'network'),
        check('support', 'Zoom support access', support.ok ? 'pass' : 'warn', support.ok ? 'Verified HTTPS/TLS connection to Zoom Support.' : `Support connection failed: ${support.reason}`, support.ok ? '' : 'You may need another network to send a Zoom support report.', 'network')
      ];
      if (primary.ok) {
        const [q, clock, issuer, udp] = await Promise.all([
          networkQuality({ signal: ctx.signal }),
          clockSkewCheck({ signal: ctx.signal }),
          tlsIssuerCheck(),
          udpMediaProbe({ signal: ctx.signal })
        ]);
        ctx.network = { ...q.metrics, udp_reachable: udp.meta?.reachable ?? null, ssl_inspection: issuer.meta?.ssl_inspection ?? false, clock_skew_s: clock.meta?.skew_seconds ?? null };
        items.push(...q.checks, clock, issuer, udp);
      } else {
        for (const [id, name] of [['latency', 'Latency to Zoom'], ['jitter', 'Connection stability (jitter)'], ['bandwidth', 'Download speed to Zoom']]) {
          items.push(check(id, name, 'info', 'Not measured: secure connection to zoom.us failed.', '', 'network'));
        }
        const clock = await clockSkewCheck({ tlsReason: primary.reason, signal: ctx.signal });
        items.push(clock);
        items.push(check('tls-issuer', 'TLS certificate integrity', 'info', 'Not measured: secure connection to zoom.us failed.', '', 'network'));
        items.push(check('media-udp', 'UDP media path (STUN)', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
      }
      return items;
    }
  });
  reg.register({
    id: 'meeting-health',
    name: 'Meeting health checks',
    category: 'system',
    parallel: true,
    async run() {
      return meetingHealthChecks();
    }
  });
  return reg;
}

async function scan(onCheck = () => {}, options = {}) {
  const ctx = {
    existingZoom: options.existingZoom || null,
    zoom: null,
    network: null,
    signal: options.signal || null
  };
  const reg = options.registry || createDefaultCheckRegistry();
  const checks = await reg.runAll({
    context: ctx,
    signal: options.signal || null,
    concurrency: 3,
    onCheck: async (item, index) => onCheck(item, index, TOTAL_EXPECTED_CHECKS)
  });
  return { checks, zoom: ctx.zoom || await detectZoom(), network: ctx.network, summary: osSummary(), at: new Date().toISOString() };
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
