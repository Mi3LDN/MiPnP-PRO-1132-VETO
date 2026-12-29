'use strict';
/** Measures connection quality to Zoom's servers: latency, jitter, packet/probe loss, and download speed.
 *  Connects only to zoom.us over HTTPS; no third-party speed-test hosts and no uploads. */
const net = require('node:net');
const tls = require('node:tls');
const https = require('node:https');
const { URL } = require('node:url');
const { check } = require('./check-model');

const ZOOM_HOST = 'zoom.us';
const THROUGHPUT_URL = 'https://zoom.us/client/latest/Zoom.pkg';
const ALLOWED_HOST = /(^|\.)zoom\.us$/i;

/** Measures single-RTT TCP connect latency to port 443 (avoids inflating RTT by 2-3x TLS handshake overhead). */
function tcpConnectMs(host = ZOOM_HOST, timeout = 3500, signal = null) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(null);
    let done = false;
    const t0 = process.hrtime.bigint();
    const finish = ms => {
      if (done) return;
      done = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      socket.destroy();
      resolve(ms);
    };
    const socket = net.connect({ host, port: 443, timeout }, () => {
      finish(Number(process.hrtime.bigint() - t0) / 1e6);
    });
    const onAbort = () => finish(null);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));
  });
}

function handshakeMs(host = ZOOM_HOST, timeout = 3500, signal = null) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(null);
    let done = false;
    const t0 = process.hrtime.bigint();
    const finish = ms => {
      if (done) return;
      done = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      socket.destroy();
      resolve(ms);
    };
    const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: true, timeout }, () => {
      finish(socket.authorized ? Number(process.hrtime.bigint() - t0) / 1e6 : null);
    });
    const onAbort = () => finish(null);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));
  });
}

function stats(samples) {
  const attempted = Array.isArray(samples) ? samples.length : 0;
  const ok = (samples || []).filter(n => Number.isFinite(n) && n >= 0);
  if (!ok.length) return null;
  const sorted = [...ok].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const diffs = ok.slice(1).map((n, i) => Math.abs(n - ok[i]));
  const jitter = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const lossPct = attempted > 0 ? Math.round(((attempted - ok.length) / attempted) * 100) : 0;
  return {
    median: Math.round(median),
    jitter: Math.round(jitter),
    min: Math.round(sorted[0]),
    max: Math.round(sorted[sorted.length - 1]),
    samples: ok.length,
    attempted,
    lossPct
  };
}

function download(url, { maxBytes = 8 * 1024 * 1024, maxMs = 4500, redirects = 0, get = https.get, signal = null } = {}) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(null);
    let parsed;
    try { parsed = new URL(url); } catch { return resolve(null); }
    if (parsed.protocol !== 'https:' || !ALLOWED_HOST.test(parsed.hostname) || redirects > 5) return resolve(null);
    const req = get(parsed, { timeout: 6000, headers: { Range: `bytes=0-${maxBytes - 1}`, 'User-Agent': `MiPnP-PRO-1132-VETO/${require('../package.json').version}` } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode || 0) && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, parsed).toString(); } catch { return resolve(null); }
        return download(next, { maxBytes, maxMs, redirects: redirects + 1, get, signal }).then(resolve);
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return resolve(null); }
      const t0 = process.hrtime.bigint();
      let bytes = 0, done = false;
      const finish = (capped = false) => {
        if (done) return;
        done = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        const sec = Number(process.hrtime.bigint() - t0) / 1e9;
        if (bytes <= 256 * 1024) return resolve(null);
        if (sec <= 0.2) return resolve({ mbps: Number((bytes * 8 / 0.2 / 1e6).toFixed(1)), bytes, seconds: Number(sec.toFixed(2)), atLeast: true });
        resolve({ mbps: Number((bytes * 8 / sec / 1e6).toFixed(1)), bytes, seconds: Number(sec.toFixed(2)) });
      };
      const onAbort = () => { clearTimeout(stop); res.destroy(); req.destroy(); if (!done) { done = true; resolve(null); } };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const stop = setTimeout(() => { res.destroy(); finish(); }, maxMs);
      if (typeof stop.unref === 'function') stop.unref();
      res.on('data', chunk => { bytes += chunk.length; if (bytes >= maxBytes) { clearTimeout(stop); res.destroy(); finish(true); } });
      res.on('end', () => { clearTimeout(stop); finish(); });
      res.on('error', () => { clearTimeout(stop); finish(); });
    });
    const onReqAbort = () => { req.destroy(); resolve(null); };
    if (signal) signal.addEventListener('abort', onReqAbort, { once: true });
    req.on('close', () => { if (signal) signal.removeEventListener('abort', onReqAbort); });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function grade(value, passBelow, warnBelow) {
  return value === null ? 'info' : value < passBelow ? 'pass' : value < warnBelow ? 'warn' : 'fail';
}

async function networkQuality({ probe = tcpConnectMs, fetcher = download, samples = 5, signal = null } = {}) {
  const times = [];
  for (let i = 0; i < samples; i++) {
    if (signal?.aborted) break;
    const ms = await probe(ZOOM_HOST, 3500, signal);
    times.push(ms);
    if (ms === null && i === 0) break;
  }
  const s = stats(times);
  const checks = [];
  if (!s) {
    checks.push(check('latency', 'Latency to Zoom', 'fail', 'zoom.us could not be reached for a latency test.', 'Check your connection, firewall, proxy or VPN.', 'network'));
    checks.push(check('jitter', 'Connection stability (jitter)', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
    checks.push(check('bandwidth', 'Download speed to Zoom', 'info', 'Not measured: zoom.us unreachable.', '', 'network'));
    return { checks, metrics: { latency_ms: null, jitter_ms: null, download_mbps: null, loss_pct: 100 } };
  }
  const lat = grade(s.median, 150, 300);
  const jit = s.lossPct >= 40 ? 'fail' : s.lossPct > 0 && grade(s.jitter, 30, 60) === 'pass' ? 'warn' : grade(s.jitter, 30, 60);
  const lossNote = s.lossPct > 0 ? ` · ${s.lossPct}% probe loss` : '';
  checks.push(check('latency', 'Latency to Zoom', lat, `${s.median} ms median RTT to zoom.us (${s.samples}/${s.attempted} samples${lossNote}).`, lat === 'pass' ? '' : 'Use a wired connection or move closer to the Wi-Fi router; pause large downloads.', 'network'));
  checks.push(check('jitter', 'Connection stability (jitter)', jit, `${s.jitter} ms average variation between samples${lossNote}.`, jit === 'pass' ? '' : 'Unstable connection: try Ethernet, another network, or turn off VPN.', 'network'));
  const d = signal?.aborted ? null : await fetcher(THROUGHPUT_URL, { signal });
  const bw = d ? (d.mbps >= 3.0 ? 'pass' : d.mbps >= 1.5 ? 'warn' : 'fail') : 'info';
  checks.push(check('bandwidth', 'Download speed to Zoom', bw, d ? `${d.atLeast ? 'At least ' : ''}${d.mbps} Mbps download from Zoom's servers.` : 'Download speed could not be measured.', bw === 'pass' || bw === 'info' ? '' : 'Below Zoom’s HD guidance (about 3 Mbps). Close other streaming or use a faster connection.', 'network'));
  return { checks, metrics: { latency_ms: s.median, jitter_ms: s.jitter, download_mbps: d ? d.mbps : null, loss_pct: s.lossPct } };
}

module.exports = { networkQuality, stats, download, handshakeMs, tcpConnectMs };
