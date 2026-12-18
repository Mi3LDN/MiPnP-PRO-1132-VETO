'use strict';
/** Checks GitHub Releases for a newer MiPnP+ PRO build. It only reports and links to the release page;
 *  installation happens through the signed DMG/EXE, which macOS Gatekeeper and Windows Authenticode verify.
 *  Disabled until package.json "mipnp.updateRepo" is set to "owner/repo". */
const https = require('node:https');
const pkg = require('../package.json');

function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}
function getJson(url, get = https.get) {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { 'User-Agent': `MiPnP-PRO-1132-VETO/${pkg.version}`, Accept: 'application/vnd.github+json' }, timeout: 6000 }, res => {
      let data = ''; res.on('data', c => { data += c; if (data.length > 512 * 1024) req.destroy(); });
      res.on('end', () => { if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`)); try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid response')); } });
    });
    req.on('timeout', () => req.destroy(new Error('Timed out'))); req.on('error', reject);
  });
}
async function checkAppUpdate({ repo = pkg.mipnp?.updateRepo, current = pkg.version, fetchJson = getJson } = {}) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return { status: 'not-configured', current };
  try {
    const rel = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
    const latest = String(rel.tag_name || '').replace(/^v/, '');
    const url = String(rel.html_url || '');
    if (!/^https:\/\/github\.com\//.test(url)) return { status: 'unavailable', current, detail: 'Unexpected release link.' };
    return newer(latest, current) ? { status: 'available', current, latest, url } : { status: 'current', current, latest };
  } catch (error) { return { status: 'unavailable', current, detail: error.message }; }
}
module.exports = { checkAppUpdate, newer };
