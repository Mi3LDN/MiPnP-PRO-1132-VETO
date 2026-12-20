'use strict';
/** Checks GitHub Releases for a newer 1132 VETO build. Preview builds may see prereleases. It only links to the release page;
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
function acceptedRelease(release, repo) {
  if (!release || typeof release !== 'object' || release.draft === true) return null;
  const tag = String(release.tag_name || '');
  if (!/^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(tag)) return null;
  let url;
  try { url = new URL(String(release.html_url || '')); } catch { return null; }
  // Never open an unrelated GitHub URL supplied as release metadata.
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' ||
      url.pathname !== '/' + repo + '/releases/tag/' + encodeURIComponent(tag) ||
      url.search || url.hash) return null;
  return {version: tag.replace(/^v/, ''), url: url.toString(), prerelease: release.prerelease === true};
}
async function checkAppUpdate({
  repo = pkg.mipnp?.updateRepo,
  current = pkg.version,
  channel = pkg.mipnp?.updateChannel || 'stable',
  fetchJson = getJson
} = {}) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return {status: 'not-configured', current};
  // Only explicitly configured preview builds may receive prerelease notifications.
  const preview = channel === 'preview';
  try {
    const endpoint = preview ? 'releases?per_page=20' : 'releases/latest';
    const data = await fetchJson('https://api.github.com/repos/' + repo + '/' + endpoint);
    const releases = (Array.isArray(data) ? data : [data])
      .map(r => acceptedRelease(r, repo))
      .filter(Boolean)
      .filter(r => preview || !r.prerelease);
    if (!releases.length) return {status: 'unavailable', current, detail: 'No published release found on the selected channel.'};
    const best = releases.reduce((a,b) => newer(b.version,a.version) ? b : a);
    return newer(best.version,current)
      ? {status:'available',current,latest:best.version,url:best.url,prerelease:best.prerelease}
      : {status:'current',current,latest:best.version};
  } catch (error) { return {status:'unavailable',current,detail:error.message}; }
}
module.exports = {checkAppUpdate,newer,acceptedRelease};
