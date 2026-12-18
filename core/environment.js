'use strict';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
function inspectNetwork() {
  const all = os.networkInterfaces();
  const adapters = Object.entries(all).map(([name, list]) => ({
    label: /^(en|eth|Ethernet)/i.test(name) ? 'Ethernet / Wi-Fi' : /^(utun|tun|tap|ppp|wg)/i.test(name) ? 'Tunnel / VPN' : /^(lo|Loopback)/i.test(name) ? 'Loopback' : 'Network adapter',
    active: (list || []).some(x => !x.internal),
    family: [...new Set((list || []).map(x => x.family))]
  }));
  const physicalActive = adapters.some(x => x.active && x.label === 'Ethernet / Wi-Fi');
  const vpnDetected = adapters.some(x => x.active && x.label === 'Tunnel / VPN');
  const proxyVars = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy'].some(x => Boolean(process.env[x]));
  return { adapterCount: adapters.length, activeCount: adapters.filter(x => x.active).length, vpnDetected, environmentProxyDetected: proxyVars, physicalActive, adapters };
}
async function networkPreflight() {
  const data = inspectNetwork();
  const info = [];
  if (data.vpnDetected) info.push('VPN/tunnel interface detected');
  if (data.environmentProxyDetected) info.push('Environment proxy configured');
  info.push(`${data.activeCount} active interface(s)`);
  return { status: data.activeCount ? 'passed' : 'warning', detail: info.join(' · ') + '. No interface identity changed.', data };
}
async function mediaPermissions() {
  if (process.platform === 'darwin') {
    // TCC does not provide a reliable unprivileged query API for all permission states.
    return { status: 'skipped', detail: 'Camera and microphone are never opened automatically. Use the device test buttons to check them.' };
  }
  if (process.platform === 'win32') return { status: 'skipped', detail: 'Camera and microphone are never opened automatically. Use the device test buttons to check them.' };
  return { status: 'skipped', detail: 'Camera and microphone are never opened automatically. Use the device test buttons to check them.' };
}
async function managedZoomPolicy() {
  if (process.platform === 'darwin') {
    const paths = ['/Library/Managed Preferences/us.zoom.xos.plist', '/Library/Managed Preferences/zoom.us.plist'];
    return { managed: paths.some(p => fs.existsSync(p)), source: 'macOS managed-preferences file check' };
  }
  if (process.platform === 'win32') {
    try { const r = await exec('reg.exe', ['query', 'HKLM\\SOFTWARE\\Policies\\Zoom', '/s'], { timeout: 4000, windowsHide: true }); return { managed: /Zoom/i.test(r.stdout), source: 'Windows policy registry' }; }
    catch { return { managed: false, source: 'Windows policy registry (not detected)' }; }
  }
  return { managed: false, source: 'Not supported on this operating system' };
}
module.exports = { inspectNetwork, networkPreflight, mediaPermissions, managedZoomPolicy };
