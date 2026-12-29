'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { URL } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

const MAX_REDIRECTS = 6;
const MAX_INSTALLER_BYTES = 650 * 1024 * 1024;
const ALLOWED_HOST = /(^|\.)zoom\.us$/i;

function installerEndpoint(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? 'https://zoom.us/client/latest/Zoom.pkg?archType=arm64'
      : 'https://zoom.us/client/latest/Zoom.pkg';
  }
  if (platform === 'win32') {
    const archType = arch === 'arm64' ? 'winarm64' : arch === 'x64' ? 'x64' : '';
    return `https://zoom.us/client/latest/ZoomInstallerFull.exe${archType ? `?archType=${archType}` : ''}`;
  }
  throw new Error('Automatic Zoom update checks are supported on macOS and Windows.');
}

function assertOfficialUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) {
    throw new Error('Zoom redirected the update request to an untrusted destination.');
  }
  return url;
}

function extractVersionFromUrl(value) {
  let pathname;
  try { pathname = new URL(value).pathname; } catch { pathname = String(value || ''); }
  const match = pathname.match(/\/(?:client|prod)\/(\d+\.\d+\.\d+(?:\.\d+)?)(?:\/|$)/i);
  return match ? match[1] : '';
}

function versionParts(value) {
  const match = String(value || '').match(/\d+(?:\.\d+){1,3}/);
  return match ? match[0].split('.').map(Number) : [];
}

function compareVersions(current, latest) {
  const a = versionParts(current);
  const b = versionParts(latest);
  if (a.length < 3 || b.length < 3) throw new Error('A valid Zoom version could not be read.');
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0) ? -1 : 1;
  }
  // Build numbers are platform-specific. Compare them only when both sides expose one.
  if (a.length > 3 && b.length > 3 && a[3] !== b[3]) return a[3] < b[3] ? -1 : 1;
  return 0;
}

function headRequest(url, timeout = 12000) {
  const requestOnce = (method, extraHeaders = {}) => new Promise((resolve, reject) => {
    const parsed = assertOfficialUrl(url);
    const req = https.request(parsed, {
      method,
      timeout,
      headers: { 'User-Agent': `MiPnP-PRO-1132-VETO/${require('../package.json').version}`, Accept: '*/*', ...extraHeaders }
    }, res => {
      const result = { statusCode: res.statusCode || 0, location: res.headers.location || '', url: parsed.toString() };
      res.resume();
      resolve(result);
    });
    req.on('timeout', () => req.destroy(new Error('Zoom update check timed out.')));
    req.on('error', reject);
    req.end();
  });
  return requestOnce('HEAD').then(result => {
    if ([403, 405, 501].includes(result.statusCode)) return requestOnce('GET', { Range: 'bytes=0-0' });
    return result;
  });
}

async function resolveLatestZoom(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const request = options.headRequest || headRequest;
  let currentUrl = installerEndpoint(platform, arch);
  for (let i = 0; i < MAX_REDIRECTS; i++) {
    const response = await request(currentUrl);
    if (response.location) {
      const next = assertOfficialUrl(response.location, currentUrl);
      const version = extractVersionFromUrl(next.toString());
      if (version) return { version, downloadUrl: next.toString(), checkedAt: new Date().toISOString(), source: 'Zoom official installer redirect' };
      currentUrl = next.toString();
      continue;
    }
    const version = extractVersionFromUrl(response.url || currentUrl);
    if (response.statusCode >= 200 && response.statusCode < 300 && version) {
      return { version, downloadUrl: response.url || currentUrl, checkedAt: new Date().toISOString(), source: 'Zoom official installer URL' };
    }
    throw new Error(`Zoom's official update service returned HTTP ${response.statusCode || 'unknown'} without a versioned installer link.`);
  }
  throw new Error("Zoom's update service returned too many redirects.");
}

async function checkZoomUpdate(zoom, options = {}) {
  const checkedAt = new Date().toISOString();
  if (!zoom || !zoom.installed) return { status: 'not-installed', installed: false, updateAvailable: false, currentVersion: '', latestVersion: '', checkedAt };
  const currentVersion = String(zoom.version || '').trim();
  if (!currentVersion) return { status: 'unknown', installed: true, updateAvailable: false, currentVersion: '', latestVersion: '', checkedAt, detail: 'Zoom is installed, but its version could not be read.' };
  try {
    const latest = await resolveLatestZoom(options);
    const comparison = compareVersions(currentVersion, latest.version);
    return {
      status: comparison < 0 ? 'update-available' : 'current',
      installed: true,
      updateAvailable: comparison < 0,
      currentVersion,
      latestVersion: latest.version,
      downloadUrl: latest.downloadUrl,
      checkedAt: latest.checkedAt,
      source: latest.source
    };
  } catch (error) {
    return { status: 'unknown', installed: true, updateAvailable: false, currentVersion, latestVersion: '', checkedAt, detail: error.message };
  }
}

function downloadFile(url, destination, redirects = 0, get = https.get, { onProgress = null, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Object.assign(new Error('Zoom installer download cancelled.'), { code: 'CANCELLED' })); return; }
    let parsed;
    try { parsed = assertOfficialUrl(url); } catch (error) { reject(error); return; }
    if (redirects > MAX_REDIRECTS) { reject(new Error('Zoom installer download exceeded the redirect limit.')); return; }
    const req = get(parsed, { timeout: 180000, headers: { 'User-Agent': `MiPnP-PRO-1132-VETO/${require('../package.json').version}` } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode || 0) && res.headers.location) {
        res.resume();
        // This callback runs outside the Promise executor: a throw here would crash the app, so reject instead.
        let next;
        try { next = assertOfficialUrl(res.headers.location, parsed); }
        catch (error) { reject(new Error(`Zoom redirected the installer download to an untrusted or invalid address (${error.message}).`)); return; }
        downloadFile(next.toString(), destination, redirects + 1, get, { onProgress, signal }).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Zoom installer download returned HTTP ${res.statusCode || 'unknown'}.`));
        return;
      }
      const expected = Number(res.headers['content-length'] || 0);
      if (expected > MAX_INSTALLER_BYTES) {
        res.destroy(); reject(new Error('Zoom installer exceeded the permitted download size.')); return;
      }
      const output = fs.createWriteStream(destination, { mode: 0o600, flags: 'w' });
      let received = 0;
      let lastReportAt = 0;
      const onAbort = () => {
        req.destroy();
        res.destroy();
        output.destroy();
        try { fs.rmSync(destination, { force: true }); } catch {}
        reject(Object.assign(new Error('Zoom installer download cancelled.'), { code: 'CANCELLED' }));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const cleanupAbort = () => { if (signal) signal.removeEventListener('abort', onAbort); };
      res.on('data', chunk => {
        received += chunk.length;
        if (received > MAX_INSTALLER_BYTES) { res.destroy(new Error('Zoom installer exceeded the permitted download size.')); return; }
        if (typeof onProgress === 'function') {
          const now = Date.now();
          if (now - lastReportAt >= 150 || (expected > 0 && received >= expected)) {
            lastReportAt = now;
            const pct = expected > 0 ? Math.min(100, Math.round((received / expected) * 100)) : null;
            try { onProgress({ received, total: expected || null, pct }); } catch {}
          }
        }
      });
      res.on('error', error => { cleanupAbort(); output.destroy(); reject(error); });
      output.on('error', error => { cleanupAbort(); reject(error); });
      output.on('finish', () => output.close(() => {
        cleanupAbort();
        if (!received) { reject(new Error('Zoom returned an empty installer file.')); return; }
        if (typeof onProgress === 'function') {
          try { onProgress({ received, total: expected || received, pct: 100 }); } catch {}
        }
        resolve({ bytes: received, path: destination });
      }));
      res.pipe(output);
    });
    req.on('timeout', () => req.destroy(new Error('Zoom installer download timed out.')));
    req.on('error', reject);
  });
}

// Zoom's Apple Developer Team ID. A name match alone is not proof of origin; the Team ID is
// bound to the Apple-issued Developer ID certificate and cannot be chosen by a third party.
const ZOOM_APPLE_TEAM_ID = 'BJ4HAAB9B3';
// Zoom renamed itself from "Zoom Video Communications, Inc." to "Zoom Communications, Inc."
// (late 2024). Accept either legal name, but only as the exact Organisation (O=) field.
const ZOOM_WINDOWS_ORG = /^Zoom (?:Video )?Communications, Inc\.?$/;
// Splits an X.500 subject such as `CN="A, B", O=C, C=US` into attributes, honouring quotes ("" is an escaped quote).
// Returns null for anything malformed, so a confusing subject is never accepted.
function parseDistinguishedName(text) {
  const s = String(text || '').trim(); const out = []; let i = 0;
  while (i < s.length) {
    while (s[i] === ' ') i++;
    const eq = s.indexOf('=', i); if (eq < 0) return null;
    const key = s.slice(i, eq).trim(); if (!/^[A-Za-z][A-Za-z0-9.]*$/.test(key)) return null;
    i = eq + 1; let value = '';
    if (s[i] === '"') {
      i++;
      for (;;) {
        if (i >= s.length) return null;
        if (s[i] === '"') { if (s[i + 1] === '"') { value += '"'; i += 2; continue; } i++; break; }
        value += s[i++];
      }
      while (s[i] === ' ') i++;
      if (i < s.length && s[i] !== ',') return null;
    } else {
      const comma = s.indexOf(',', i); const end = comma < 0 ? s.length : comma;
      value = s.slice(i, end).trim(); if (value.includes('"')) return null; i = end;
    }
    out.push({ key: key.toUpperCase(), value }); if (s[i] === ',') i++;
  }
  return out;
}

function macSignatureOk(output) {
  const text = String(output || '');
  if (!/Status:\s*signed by a developer certificate issued by Apple/i.test(text)) return false;
  // The first certificate in the chain is the leaf signer.
  const leaf = text.match(/^\s*1\.\s*(.+)$/m);
  return Boolean(leaf && /^Developer ID Installer: .+\(([A-Z0-9]{10})\)\s*$/.test(leaf[1].trim()) && leaf[1].trim().endsWith(`(${ZOOM_APPLE_TEAM_ID})`));
}
function windowsSubjectOk(subject) {
  const attrs = parseDistinguishedName(subject);
  if (!attrs) return false;
  const orgs = attrs.filter(a => a.key === 'O');
  return orgs.length === 1 && ZOOM_WINDOWS_ORG.test(orgs[0].value);
}

async function verifyInstaller(filePath, platform = process.platform) {
  if (platform === 'darwin') {
    // pkgutil exits non-zero for unsigned or broken signatures; exec() rejects in that case.
    const result = await exec('/usr/sbin/pkgutil', ['--check-signature', filePath], { timeout: 20000, maxBuffer: 1024 * 128 });
    if (!macSignatureOk(`${result.stdout || ''}\n${result.stderr || ''}`)) throw new Error(`The downloaded package is not signed with Zoom's Developer ID (${ZOOM_APPLE_TEAM_ID}).`);
    // Gatekeeper assessment additionally confirms notarisation and certificate revocation status.
    try { await exec('/usr/sbin/spctl', ['--assess', '--type', 'install', filePath], { timeout: 30000, maxBuffer: 1024 * 64 }); }
    catch { throw new Error('Gatekeeper rejected the downloaded Zoom package (not notarised or revoked).'); }
    return { valid: true, signer: `Zoom (${ZOOM_APPLE_TEAM_ID})` };
  }
  if (platform === 'win32') {
    const escaped = filePath.replace(/'/g, "''");
    const script = `$s=Get-AuthenticodeSignature -LiteralPath '${escaped}'; if ($s.Status -ne 'Valid') { exit 3 }; [Console]::Out.WriteLine($s.SignerCertificate.Subject)`;
    const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 25000, windowsHide: true, maxBuffer: 1024 * 128 });
    if (!windowsSubjectOk(result.stdout)) throw new Error('The downloaded executable is not Authenticode-signed by Zoom.');
    return { valid: true, signer: String(result.stdout).trim() };
  }
  throw new Error('Installer signature verification is unsupported on this platform.');
}

function pruneOldInstallers(directory, keepFile = '') {
  const keepName = keepFile ? path.basename(keepFile) : '';
  let removed = 0;
  try {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/^Zoom-.*\.(?:pkg|exe)$/i.test(entry.name)) continue;
      if (entry.name === keepName) continue;
      try { fs.rmSync(path.join(directory, entry.name), { force: true }); removed++; } catch {}
    }
  } catch {}
  return removed;
}

async function stageZoomInstaller(userDataPath, update, options = {}) {
  if (!update || update.status !== 'update-available' || !update.downloadUrl || !update.latestVersion) {
    throw new Error('There is no verified Zoom update ready to download.');
  }
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const dlOpts = { onProgress: options.onProgress || null, signal: options.signal || null };
  const extension = platform === 'darwin' ? 'pkg' : platform === 'win32' ? 'exe' : '';
  if (!extension) throw new Error('Automatic Zoom updates are supported on macOS and Windows.');
  const directory = path.join(userDataPath, 'zoom-updates');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, `Zoom-${update.latestVersion}-${arch}.${extension}`);
  let downloaded = false;
  if (!fs.existsSync(destination) || fs.statSync(destination).size < 1024 * 1024) {
    try { fs.rmSync(destination, { force: true }); } catch {}
    await downloadFile(update.downloadUrl, destination, 0, options.get || https.get, dlOpts);
    downloaded = true;
  }
  let stat = fs.statSync(destination);
  if (stat.size < 1024 * 1024) throw new Error('The downloaded Zoom installer is unexpectedly small.');
  let signature;
  try { signature = await verifyInstaller(destination, platform); }
  catch (error) {
    if (downloaded) throw error;
    fs.rmSync(destination, { force: true });
    await downloadFile(update.downloadUrl, destination, 0, options.get || https.get, dlOpts);
    stat = fs.statSync(destination);
    signature = await verifyInstaller(destination, platform);
  }
  pruneOldInstallers(directory, destination);
  return { path: destination, version: update.latestVersion, bytes: stat.size, signature, stagedAt: new Date().toISOString() };
}

module.exports = { macSignatureOk, windowsSubjectOk, parseDistinguishedName, downloadFile, pruneOldInstallers, ZOOM_APPLE_TEAM_ID, installerEndpoint, extractVersionFromUrl, versionParts, compareVersions, resolveLatestZoom, checkZoomUpdate, stageZoomInstaller, verifyInstaller, assertOfficialUrl };
