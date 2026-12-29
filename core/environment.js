'use strict';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const PHYSICAL_ADAPTER_RE = /^(?:en\d+|eth\d+|wlan\d*|wlp\w+|enp\w+|Ethernet|Wi-?Fi|WLAN|Wireless)/i;
const VPN_ADAPTER_RE = /^(?:utun\d*|tun\d*|tap\d*|ppp\d*|wg\d*|ipsec\d*)|(?:tailscale|wireguard|nordlynx|zerotier|openvpn|anyconnect|globalprotect|pan-?gp|fortinet|zscaler|cloudflarewarp|warp|proton|mullvad|expressvpn|surfshark|vpn)/i;
const LOOPBACK_ADAPTER_RE = /^(?:lo\d*|Loopback)/i;

function isLinkLocal(address) {
  const addr = String(address || '').toLowerCase();
  return addr.startsWith('fe80:') || addr.startsWith('169.254.') || addr === '::1' || addr.startsWith('127.');
}

function classifyAdapter(name) {
  if (LOOPBACK_ADAPTER_RE.test(name)) return 'Loopback';
  if (VPN_ADAPTER_RE.test(name)) return 'Tunnel / VPN';
  if (PHYSICAL_ADAPTER_RE.test(name)) return 'Ethernet / Wi-Fi';
  return 'Network adapter';
}

function inspectNetwork(interfaces = os.networkInterfaces()) {
  const all = interfaces || {};
  const adapters = Object.entries(all).map(([name, list]) => {
    const entries = Array.isArray(list) ? list : [];
    const label = classifyAdapter(name);
    const hasExternal = entries.some(x => !x.internal);
    // On macOS, idle system utun interfaces carry link-local fe80:: addresses; only treat a tunnel
    // as an active VPN when it carries a routable (non-link-local) IPv4 or IPv6 address.
    const hasRoutable = entries.some(x => !x.internal && !isLinkLocal(x.address));
    const active = label === 'Tunnel / VPN' ? hasRoutable : hasExternal;
    return {
      label,
      active,
      family: [...new Set(entries.map(x => x.family))]
    };
  });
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
// managed: true / false when the check succeeded; null with checked:false when it could not be read.
// Callers must treat anything other than managed === false as "do not start an installer".
async function managedZoomPolicy({ platform = process.platform, run = exec } = {}) {
  if (platform === 'darwin') {
    const paths = ['/Library/Managed Preferences/us.zoom.xos.plist', '/Library/Managed Preferences/zoom.us.plist'];
    return { managed: paths.some(p => fs.existsSync(p)), checked: true, source: 'macOS managed-preferences file check' };
  }
  if (platform === 'win32') {
    // HKLM\SOFTWARE\Policies always exists, so listing it separates "no Zoom policy" from "could not read",
    // without depending on the language of reg.exe's error messages.
    try {
      const r = await run('reg.exe', ['query', 'HKLM\\SOFTWARE\\Policies'], { timeout: 4000, windowsHide: true });
      return { managed: /\\Policies\\Zoom\s*$/im.test(String(r.stdout || '')), checked: true, source: 'Windows policy registry' };
    } catch { return { managed: null, checked: false, source: 'Windows policy registry (could not be read)' }; }
  }
  return { managed: false, checked: true, source: 'Not supported on this operating system' };
}
module.exports = { inspectNetwork, networkPreflight, mediaPermissions, managedZoomPolicy };
