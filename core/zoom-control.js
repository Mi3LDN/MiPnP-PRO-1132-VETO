'use strict';
/** Closes the Zoom desktop client before recovery, the same way on every platform:
 *  1. ask Zoom to quit normally (lets it save state),
 *  2. wait for it to exit,
 *  3. only if it is still running (or Windows helper webview processes hold cache locks), end the process.
 *  Never runs unattended; the caller must have the user's go-ahead for this run. */
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const { zoomRunning } = require('./diagnostics');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitUntilClosed(isRunning, timeoutMs, pollMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (!(await isRunning())) return true;
    await sleep(pollMs);
  }
  return !(await isRunning());
}

const WINDOWS_LOCK_HELPERS = ['ZoomWebviewHost.exe', 'zTscoder.exe'];

function plan(platform = process.platform) {
  if (platform === 'darwin') {
    return {
      graceful: ['/usr/bin/osascript', ['-e', 'tell application id "us.zoom.xos" to quit']],
      force: ['/usr/bin/pkill', ['-x', 'zoom.us']],
      extraForce: []
    };
  }
  if (platform === 'win32') {
    return {
      graceful: ['taskkill.exe', ['/IM', 'Zoom.exe', '/T']],
      force: ['taskkill.exe', ['/F', '/IM', 'Zoom.exe', '/T']],
      extraForce: WINDOWS_LOCK_HELPERS.map(img => ['taskkill.exe', ['/F', '/IM', img, '/T']])
    };
  }
  return {
    graceful: ['pkill', ['-x', 'zoom']],
    force: ['pkill', ['-KILL', '-x', 'zoom']],
    extraForce: []
  };
}

async function closeZoom({
  platform = process.platform,
  run = exec,
  isRunning = () => zoomRunning(platform),
  graceMs = 12000,
  forceMs = 6000,
  pollMs = 500
} = {}) {
  if (!(await isRunning())) return { status: 'passed', closed: false, detail: 'Zoom was not running.' };
  const steps = plan(platform);
  try { await run(steps.graceful[0], steps.graceful[1], { timeout: 10000, windowsHide: true }); }
  catch { /* fall through to wait/force */ }
  if (await waitUntilClosed(isRunning, graceMs, pollMs)) {
    return { status: 'passed', closed: true, method: 'quit', detail: 'Zoom was asked to quit and closed normally.' };
  }
  try { await run(steps.force[0], steps.force[1], { timeout: 10000, windowsHide: true }); }
  catch { /* verified below */ }
  for (const [cmd, args] of steps.extraForce || []) {
    try { await run(cmd, args, { timeout: 6000, windowsHide: true }); } catch { /* helper may not exist */ }
  }
  if (await waitUntilClosed(isRunning, forceMs, pollMs)) {
    return { status: 'passed', closed: true, method: 'force', detail: 'Zoom did not quit in time and was closed.' };
  }
  return { status: 'failed', closed: false, detail: 'Zoom could not be closed. Quit Zoom manually and run again.' };
}

// Zoom starts extra helper processes while a meeting is in progress (e.g. CptHost, aomhost).
// Their presence is a strong hint, not proof, so the app says a meeting "appears" to be in progress.
const MEETING_HELPERS = ['CptHost', 'aomhost', 'aomhost64'];
async function meetingInProgress({ platform = process.platform, run = exec } = {}) {
  const found = [];
  try {
    if (platform === 'win32') {
      const { stdout } = await run('tasklist.exe', ['/FO', 'CSV', '/NH'], { timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 });
      for (const name of MEETING_HELPERS) {
        if (new RegExp(`^"${name}\\.exe"`, 'im').test(stdout)) found.push(name);
      }
    } else {
      for (const name of MEETING_HELPERS) {
        try { await run('/usr/bin/pgrep', ['-x', name], { timeout: 3000 }); found.push(name); }
        catch (error) {
          if (error && error.code === 1) continue;
          throw error;
        }
      }
    }
  } catch { return { inMeeting: false, checked: false, evidence: [] }; }
  return { inMeeting: found.length > 0, checked: true, evidence: found };
}

module.exports = { closeZoom, plan, meetingInProgress, MEETING_HELPERS, WINDOWS_LOCK_HELPERS };
