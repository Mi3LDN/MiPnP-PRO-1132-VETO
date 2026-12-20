'use strict';
// Optional, read-only meeting-readiness checks. Never modifies system settings.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
function result(id, name, status, detail, recommendation = '') {
  return { id, name, status, detail, recommendation, category: 'readiness', testedAt: new Date().toISOString() };
}
function platformReadiness(platform = process.platform, release = os.release()) {
  const major = Number(String(release).split('.')[0]);
  if (platform === 'darwin') {
    if (!Number.isFinite(major)) return result('os-support', 'Operating-system compatibility', 'info', 'macOS version could not be classified automatically.', 'Verify current Zoom and MiPnP+ PRO 1132 VETO system requirements.');
    if (major < 19) return result('os-support', 'Operating-system compatibility', 'warn', 'This macOS release is older than the minimum for current Zoom Workplace.', 'Update macOS to a supported version before installing a current Zoom release.');
    if (major < 22) return result('os-support', 'Operating-system compatibility', 'warn', 'This operating-system release may not be supported by the current desktop utility.', 'Check both the Zoom and platform fixer compatibility requirements.');
    return result('os-support', 'Operating-system compatibility', 'pass', 'macOS release meets the supported app minimum (macOS 13+).');
  }
  if (platform === 'win32') {
    if (major < 10) return result('os-support', 'Operating-system compatibility', 'warn', 'Current Zoom Workplace requires Windows 10/11, not an earlier Windows release.', 'Upgrade Windows to a supported desktop edition.');
    return result('os-support', 'Operating-system compatibility', 'pass', 'Windows kernel version is compatible with Windows 10/11; edition and S Mode are not independently verified.');
  }
  return result('os-support', 'Operating-system compatibility', 'info', 'This MiPnP+ PRO 1132 VETO recovery build targets Windows and macOS.', 'Use an officially supported Zoom client for this operating system.');
}
function hardwareReadiness({ memoryGb, logicalCores } = {}) {
  const mem = Number(memoryGb), cores = Number(logicalCores);
  const ram = !Number.isFinite(mem) ? result('ram-target', 'Zoom RAM recommendation', 'info', 'RAM could not be assessed.')
    : mem < 4 ? result('ram-target', 'Zoom RAM recommendation', 'warn', `${mem.toFixed(1)} GB installed; below Zoom Workplace's 4 GB minimum.`, 'Use a device with at least 4 GB RAM (16 GB recommended).')
    : mem < 16 ? result('ram-target', 'Zoom RAM recommendation', 'info', `${mem.toFixed(1)} GB installed. Zoom recommends 16 GB for optimal workloads.`, 'Close unnecessary high-memory apps before HD video or screen sharing.')
    : result('ram-target', 'Zoom RAM recommendation', 'pass', `${mem.toFixed(1)} GB installed; meets Zoom's 16 GB recommendation.`);
  const cpu = !Number.isFinite(cores) ? result('cpu-target', 'Processor recommendation', 'info', 'CPU topology unavailable.')
    : cores < 2 ? result('cpu-target', 'Processor recommendation', 'warn', 'Fewer than two logical processors detected.', 'HD video and screen sharing may be limited on this device.')
    : cores < 4 ? result('cpu-target', 'Processor recommendation', 'info', `${cores} logical processors detected; Zoom recommends quad-core-class hardware.`, 'Avoid simultaneous high-CPU workloads during meetings.')
    : result('cpu-target', 'Processor recommendation', 'pass', `${cores} logical processors detected. Actual physical core count and GHz are not established.`);
  return [ram, cpu];
}
function recordingSpaceReadiness(freeGb) {
  if (freeGb == null || !Number.isFinite(freeGb)) return result('recording-space', 'Local recording headroom', 'info', 'Free recording storage could not be checked.');
  if (freeGb < 2) return result('recording-space', 'Local recording headroom', 'warn', `Only ${freeGb.toFixed(1)} GB free; local recordings and Zoom updates are at risk.`, 'Free storage before recording or installing updates.');
  if (freeGb < 10) return result('recording-space', 'Local recording headroom', 'info', `${freeGb.toFixed(1)} GB free. Long local recordings may need more space.`, 'Keep recording space available; requirements depend on quality and duration.');
  return result('recording-space', 'Local recording headroom', 'pass', `${freeGb.toFixed(1)} GB free; recording duration and quality still determine actual requirements.`);
}
function powerReadiness(output, platform = process.platform) {
  // A desktop with no battery is on mains power: that is a healthy state, not an unknown one.
  if (!String(output || '').trim()) return result('power', 'Battery and power', 'pass', 'No battery reported: mains-powered desktop.');
  if (platform === 'darwin') {
    const match = String(output).match(/(\d{1,3})%/);
    if (!match && /AC Power/i.test(output)) return result('power', 'Battery and power', 'pass', 'Mains (AC) power; no battery installed.');
    if (!match) return result('power', 'Battery and power', 'info', 'Could not parse the macOS battery status.');
    const percent = Number(match[1]);
    const ac = /AC Power/i.test(output);
    return !ac && percent <= 20
      ? result('power', 'Battery and power', 'warn', `Battery ${percent}% and running without AC power.`, 'Plug in power before a long Zoom session.')
      : result('power', 'Battery and power', 'pass', `Battery ${percent}% · ${ac ? 'AC power' : 'battery power'}.`);
  }
  if (platform === 'win32') {
    const match = String(output).trim().match(/^(\d{1,3})\s*\|\s*(\d+)$/);
    if (!match) return result('power', 'Battery and power', 'info', 'Battery status unavailable.');
    const percent = Number(match[1]), status = Number(match[2]);
    return percent <= 20 && status === 1
      ? result('power', 'Battery and power', 'warn', `Battery ${percent}% and discharging.`, 'Connect to power before extended meetings.')
      : result('power', 'Battery and power', 'pass', `Battery ${percent}%; battery status ${status}.`);
  }
  return result('power', 'Battery and power', 'info', 'Battery information not available for this platform.');
}
function tempWriteCheck({ tmpDir = os.tmpdir(), fileSystem = fs } = {}) {
  let folder;
  try {
    folder = fileSystem.mkdtempSync(path.join(tmpDir, 'mipnp-readiness-'));
    const f = path.join(folder, 'write-test');
    fileSystem.writeFileSync(f, 'ok', { flag: 'wx', mode: 0o600 });
    if (fileSystem.readFileSync(f, 'utf8') !== 'ok') throw new Error('verification mismatch');
    return result('temp-write', 'Temporary storage', 'pass', 'Temporary storage is writable (verified with a small private test file).');
  } catch {
    return result('temp-write', 'Temporary storage', 'warn', 'Temporary-storage write test failed.', 'Check available space, disk permissions, antivirus and temporary-directory access.');
  } finally {
    if (folder) { try { fileSystem.rmSync(folder, { recursive: true, force: true }); } catch { /* never report temporary file paths */ } }
  }
}
async function readBattery(platform = process.platform, command = execFileAsync) {
  try {
    if (platform === 'darwin') {
      const { stdout } = await command('/usr/bin/pmset', ['-g', 'batt'], { timeout: 2500, maxBuffer: 8192 });
      return powerReadiness(stdout, platform);
    }
    if (platform === 'win32') {
      const { stdout } = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$b=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) {"$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)"}'], { timeout: 3500, windowsHide: true, maxBuffer: 8192 });
      return powerReadiness(stdout, platform);
    }
    if (platform === 'linux') {
      const base = '/sys/class/power_supply';
      const bat = fs.existsSync(base) ? fs.readdirSync(base).find(n => /^BAT/i.test(n)) : null;
      if (!bat) return powerReadiness('', platform);
      const cap = Number(fs.readFileSync(path.join(base, bat, 'capacity'), 'utf8'));
      const status = fs.readFileSync(path.join(base, bat, 'status'), 'utf8').trim();
      return cap <= 20 && /Discharging/i.test(status) ? result('power', 'Battery and power', 'warn', `Battery ${cap}% and discharging.`, 'Connect to power before extended meetings.') : result('power', 'Battery and power', 'pass', `Battery ${cap}% · ${status}.`);
    }
  } catch { /* battery check must not block the entire run */ }
  return result('power', 'Battery and power', 'info', 'Battery state not available; no device settings changed.');
}
async function meetingHealthChecks(options = {}) {
  const platform = options.platform || process.platform;
  const release = options.release || os.release();
  const mem = options.memoryGb ?? os.totalmem() / (1024 ** 3);
  const cores = options.logicalCores ?? os.cpus().length;
  let freeGb = options.freeGb;
  if (freeGb === undefined) {
    try { const s = fs.statfsSync(os.homedir()); freeGb = s.bavail * s.bsize / (1024 ** 3); } catch { freeGb = null; }
  }
  const power = options.power || await readBattery(platform, options.command || execFileAsync);
  return [platformReadiness(platform, release), ...hardwareReadiness({memoryGb:mem,logicalCores:cores}), recordingSpaceReadiness(freeGb), tempWriteCheck({ tmpDir:options.tmpDir || os.tmpdir() }), power];
}
module.exports = { platformReadiness, hardwareReadiness, recordingSpaceReadiness, powerReadiness, tempWriteCheck, readBattery, meetingHealthChecks };
