'use strict';
// Auditable platform compatibility preflights. Do not collect MAC addresses, IPs,
// account identifiers or user data; don't imply an unsupported action happened.
const os = require('node:os');
const fs = require('node:fs');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const exec = promisify(execFile);
const { inspectNetwork } = require('./environment');
const { deepStateCandidates } = require('./advanced');

async function processes() {
  const cmd = process.platform === 'win32' ? 'tasklist.exe' : '/usr/bin/pgrep';
  const args = process.platform === 'win32' ? ['/FO', 'CSV', '/NH'] : ['-ifl', 'zoom|zTscoder|CptHost|ZoomOpener|zoom.us'];
  try {
    const { stdout } = await exec(cmd, args, { timeout: 4500, maxBuffer: 512 * 1024, windowsHide: true });
    const matching = String(stdout || '').split(/\r?\n/).filter(line => /zoom|ztscoder|cpthost/i.test(line));
    // Never include raw process command lines or paths: they can contain PII or URLs.
    return { status: 'passed', detail: `${matching.length} possible Zoom or helper process(es) detected; no process was terminated.`, count: matching.length };
  } catch (error) {
    if ((error.code === 1 || error.code === '1') && process.platform !== 'win32') return {status:'passed', detail:'No Zoom helper processes matched.'};
    return {status:'warning', detail:'Zoom helper process inventory could not be verified; no process termination attempted.'};
  }
}
function interfaceStatus() {
  const n = inspectNetwork();
  return { status:n.activeCount ? 'passed' : 'warning', detail:`${n.activeCount} active interface(s); ${n.vpnDetected?'VPN/tunnel detected':'no VPN/tunnel interface detected'}; ${n.environmentProxyDetected?'proxy environment configured':'no proxy environment detected'}. Identity unchanged.` };
}
async function systemPrivileges() {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await exec('sc.exe', ['query','seclogon'], {timeout:4500,maxBuffer:128000,windowsHide:true});
      const match = /STATE\s*:\s*\d+\s+([A-Z_]+)/i.exec(stdout);
      return {status:match ? 'passed' : 'warning',detail:`Windows Secondary Logon (seclogon) service state: ${match?.[1] || 'unverified'}. Administrator approval may still be required; no helper account created.`};
    } catch { return {status:'warning',detail:'Windows Secondary Logon service status unavailable. No helper account created.'}; }
  }
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  return { status:'passed', detail: isRoot ? 'Elevated process detected; maintenance still requires per-action consent.' : 'Standard user permissions. Operating-system administrator prompts may appear for system changes.' };
}
function identityCompatibility() {
  if (process.platform === 'darwin') {
    const major = Number(os.release().split('.')[0]);
    return { status:'skipped', detail:major >= 23 ? 'MAC-address changes are not supported on current macOS releases and are excluded from automatic maintenance.' : 'Network identity changes are not executed automatically.' };
  }
  return {status:'skipped',detail:'Network identity changes are not run automatically or used to bypass account restrictions.'};
}
function localStateInventory() {
  const items = deepStateCandidates();
  const found = items.filter(file => {try {return fs.existsSync(file);}catch{return false;}});
  return {status:'passed',detail:`${found.length} of ${items.length} allowlisted Zoom preference, saved-state and diagnostic log locations detected. The full macOS Application Support folder may include cached sign-in state; back up before resetting.`,found:found.length};
}
function launchCompatibility() {
  return {status:'skipped',detail:'Nonstandard Zoom launch was not validated against current Zoom builds. A standard verified Zoom launch is available; sandbox identity evasion is not attempted.'};
}
function originalScopeStatus() {
  return {status:'skipped',detail:'Platform workflow stages inventoried. Unsupported or unverified operations are not represented as complete.'};
}
module.exports = {processes,interfaceStatus,systemPrivileges,identityCompatibility,localStateInventory,launchCompatibility,originalScopeStatus};
