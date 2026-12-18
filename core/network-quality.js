'use strict';
/** Network quality to Zoom: latency and jitter (repeated TLS handshakes to zoom.us) and download throughput
 *  (a capped, partial download of Zoom's own public installer from Zoom's CDN). Nothing is uploaded and
 *  nothing is saved; the bytes are discarded. Thresholds follow Zoom's published bandwidth guidance:
 *  about 3.0 Mbps for 1080p group video, 1.5 Mbps for 720p. */
const tls = require('node:tls');
const https = require('node:https');
const { check } = require('./diagnostics');

const ZOOM_HOST = /(^|\.)zoom\.us$/i;
const THROUGHPUT_URL = 'https://zoom.us/client/latest/ZoomInstallerFull.exe';
const MAX_BYTES = 6 * 1024 * 1024, MAX_MS = 8000;

function handshakeMs(host = 'zoom.us', timeout = 2500) {
  return new Promise(resolve => {
    const t0 = process.hrtime.bigint();
    const socket = tls.connect({ host, port: 443, servername: host, timeout }, () => { const ms = Number(process.hrtime.bigint() - t0) / 1e6; socket.end(); resolve(ms); });
    socket.on('timeout', () => { socket.destroy(); resolve(null); });
    socket.on('error', () => resolve(null));
  });
}
function stats(samples) {
  const ok = samples.filter(Number.isFinite);
  if (!ok.length) return null;
  const sorted = [...ok].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  let jitter = 0; for (let i = 1; i < ok.length; i++) jitter += Math.abs(ok[i] - ok[i - 1]);
  jitter = ok.length > 1 ? jitter / (ok.length - 1) : 0;
  return { median: Math.round(median), jitter: Math.round(jitter), samples: ok.length };
}
function download(url, { maxBytes = MAX_BYTES, maxMs = MAX_MS, redirects = 3, get = https.get } = {}) {
  return new Promise(resolve => {
    let u; try { u = new URL(url); } catch { return resolve(null); }
    if (u.protocol !== 'https:' || !ZOOM_HOST.test(u.hostname)) return resolve(null);
    const req = get(u, { headers: { Range: `bytes=0-${maxBytes - 1}`, 'User-Agent': 'MiPnP-PRO-1132-VETO network test' }, timeout: 4000 }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        // Runs outside the Promise executor: an invalid Location must not throw here.
        let next; try { next = new URL(res.headers.location, u).toString(); } catch { return resolve(null); }
        return resolve(download(next, { maxBytes, maxMs, redirects: redirects - 1, get }));
      }
      if (![200, 206].includes(res.statusCode)) { res.resume(); return resolve(null); }
      const t0 = process.hrtime.bigint(); let bytes = 0;
      let done = false;
      const finish = (capped = false) => {
        if (done) return; done = true;
        const sec = Number(process.hrtime.bigint() - t0) / 1e9;
        if (bytes <= 256 * 1024) return resolve(null);
        // A capped sample that finished in under 0.2 s is too fast to time precisely; the true speed is at
        // least the cap divided by 0.2 s, so report that lower bound instead of "could not be measured".
        if (capped && sec <= 0.2) return resolve({ mbps: Number((bytes * 8 / 0.2 / 1e6).toFixed(1)), bytes, seconds: Number(sec.toFixed(2)), atLeast: true });
        resolve(sec > 0.2 ? { mbps: Number((bytes * 8 / sec / 1e6).toFixed(1)), bytes, seconds: Number(sec.toFixed(2)) } : null);
      };
      const stop = setTimeout(() => { res.destroy(); finish(); }, maxMs);
      res.on('data', chunk => { bytes += chunk.length; if (bytes >= maxBytes) { clearTimeout(stop); res.destroy(); finish(true); } });
      res.on('end', () => { clearTimeout(stop); finish(); });
      res.on('error', () => { clearTimeout(stop); finish(); });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
function grade(value, passBelow, warnBelow) { return value === null ? 'info' : value < passBelow ? 'pass' : value < warnBelow ? 'warn' : 'fail'; }
async function networkQuality({ probe = handshakeMs, fetcher = download, samples = 5 } = {}) {
  const times = [];
  for (let i = 0; i < samples; i++) { const ms = await probe(); times.push(ms); if (ms === null && i === 0) break; }
  const s = stats(times);
  const checks = [];
  if (!s) {
    checks.push(check('latency', 'Latency to Zoom', 'fail', 'zoom.us could not be reached for a latency test.', 'Check your connection, firewall, proxy or VPN.', 'network'));
    checks.push(check('jitter', 'Connection stability (jitter)', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
    checks.push(check('bandwidth', 'Download speed to Zoom', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
    return { checks, metrics: { latency_ms: null, jitter_ms: null, download_mbps: null } };
  }
  const lat = grade(s.median, 150, 300), jit = grade(s.jitter, 30, 60);
  checks.push(check('latency', 'Latency to Zoom', lat, `${s.median} ms median connection time to zoom.us (${s.samples} samples).`, lat === 'pass' ? '' : 'Use a wired connection or move closer to the Wi-Fi router; pause large downloads.', 'network'));
  checks.push(check('jitter', 'Connection stability (jitter)', jit, `${s.jitter} ms average variation between samples.`, jit === 'pass' ? '' : 'Unstable connection: try Ethernet, another network, or turn off VPN.', 'network'));
  const d = await fetcher(THROUGHPUT_URL);
  const bw = d ? (d.mbps >= 3.0 ? 'pass' : d.mbps >= 1.5 ? 'warn' : 'fail') : 'info';
  checks.push(check('bandwidth', 'Download speed to Zoom', bw, d ? `${d.atLeast ? 'At least ' : ''}${d.mbps} Mbps download from Zoom's servers.` : 'Download speed could not be measured.', bw === 'pass' || bw === 'info' ? '' : 'Below Zoom’s HD guidance (about 3 Mbps). Close other streaming or use a faster connection.', 'network'));
  return { checks, metrics: { latency_ms: s.median, jitter_ms: s.jitter, download_mbps: d ? d.mbps : null } };
}
module.exports = { networkQuality, stats, download, handshakeMs };
