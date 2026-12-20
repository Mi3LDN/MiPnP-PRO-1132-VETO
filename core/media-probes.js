'use strict';
/** Next-generation Zoom media-path and trust diagnostics:
 *  1. System clock / NTP skew check (via HTTPS Date header from zoom.us — zero third-party hosts).
 *  2. TLS certificate issuer inspection (detects corporate SSL-inspecting MITM proxies).
 *  3. UDP/STUN media reachability probe (detects firewalls blocking Zoom real-time audio/video UDP). */
const https = require('node:https');
const tls = require('node:tls');
const dgram = require('node:dgram');
const crypto = require('node:crypto');

const KNOWN_PUBLIC_CAS = /digicert|sectigo|globalsign|let'?s encrypt|amazon|google trust|cloudflare|entrust|quovadis|godaddy|baltimore|usertrust|comodo|starfield|identrust|isrg|zoom/i;
const KNOWN_PROXY_VENDORS = /zscaler|netskope|palo alto|fortinet|fortigate|cisco umbrella|bluecoat|symantec|forcepoint|checkpoint|sophos|mcafee|barracuda|iboss|cloudflare gateway|warp|mitmproxy|charles|fiddler|corporate|internal|enterprise/i;

function makeCheck(id, name, status, detail, recommendation = '', category = 'network', meta = undefined) {
  const out = { id, name, status, detail, recommendation, category, testedAt: new Date().toISOString() };
  if (meta) out.meta = meta;
  return out;
}

function fetchZoomDateHeader(timeout = 4500) {
  return new Promise(resolve => {
    let settled = false;
    const done = value => { if (settled) return; settled = true; resolve(value); };
    const req = https.request('https://zoom.us/', { method: 'HEAD', timeout }, res => {
      const dateHeader = res.headers?.date || '';
      res.resume();
      const parsed = dateHeader ? Date.parse(dateHeader) : NaN;
      done(Number.isFinite(parsed) ? parsed : null);
    });
    req.on('timeout', () => { req.destroy(); done(null); });
    req.on('error', () => done(null));
    req.end();
  });
}

async function clockSkewCheck({ fetchDate = fetchZoomDateHeader, now = () => Date.now() } = {}) {
  const remoteMs = await fetchDate();
  if (!Number.isFinite(remoteMs)) {
    return makeCheck('clock-skew', 'System clock accuracy', 'info', 'System clock skew could not be measured against zoom.us.', '', 'system');
  }
  const skewSec = Math.round(Math.abs(now() - remoteMs) / 1000);
  if (skewSec > 120) {
    return makeCheck(
      'clock-skew',
      'System clock accuracy',
      'fail',
      `System clock differs from zoom.us server time by ${skewSec}s.`,
      'Enable automatic date and time (NTP) in operating-system settings; large clock drift breaks TLS and Zoom sign-in.',
      'system',
      { skew_seconds: skewSec }
    );
  }
  if (skewSec > 45) {
    return makeCheck(
      'clock-skew',
      'System clock accuracy',
      'warn',
      `System clock differs from zoom.us server time by ${skewSec}s.`,
      'Sync your device clock automatically so TLS and session tokens stay valid.',
      'system',
      { skew_seconds: skewSec }
    );
  }
  return makeCheck(
    'clock-skew',
    'System clock accuracy',
    'pass',
    `System clock is within ${skewSec}s of zoom.us network time.`,
    '',
    'system',
    { skew_seconds: skewSec }
  );
}

function inspectTlsCertificate(hostname = 'zoom.us', timeout = 4500) {
  return new Promise(resolve => {
    let done = false;
    const finish = val => { if (done) return; done = true; try { socket.destroy(); } catch {} resolve(val); };
    const socket = tls.connect({ host: hostname, port: 443, servername: hostname, rejectUnauthorized: true, timeout }, () => {
      try {
        const cert = socket.getPeerCertificate(true);
        const issuerOrg = String(cert?.issuer?.O || cert?.issuer?.CN || '').trim();
        const issuerCn = String(cert?.issuer?.CN || '').trim();
        const subjectCn = String(cert?.subject?.CN || '').trim();
        const validTo = cert?.valid_to || '';
        finish({ ok: socket.authorized, issuerOrg, issuerCn, subjectCn, validTo });
      } catch {
        finish({ ok: false, issuerOrg: '', issuerCn: '', subjectCn: '', validTo: '' });
      }
    });
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));
  });
}

async function tlsIssuerCheck({ probeCert = inspectTlsCertificate } = {}) {
  const cert = await probeCert('zoom.us');
  if (!cert || !cert.ok) {
    return makeCheck('tls-issuer', 'TLS certificate integrity', 'info', 'Certificate chain could not be inspected.', '', 'network');
  }
  const combined = `${cert.issuerOrg} ${cert.issuerCn}`.trim();
  const isProxy = KNOWN_PROXY_VENDORS.test(combined);
  const isKnownPublic = KNOWN_PUBLIC_CAS.test(combined);
  if (isProxy || (!isKnownPublic && combined)) {
    return makeCheck(
      'tls-issuer',
      'TLS certificate integrity',
      'warn',
      `TLS to zoom.us is re-signed by "${cert.issuerOrg || cert.issuerCn}". Corporate SSL inspection may interfere with Zoom authentication.`,
      'Ask your network administrator to bypass SSL inspection for *.zoom.us and *.zoom.com, or test on another network.',
      'network',
      { issuer: cert.issuerOrg || cert.issuerCn, ssl_inspection: true }
    );
  }
  return makeCheck(
    'tls-issuer',
    'TLS certificate integrity',
    'pass',
    `Standard public TLS certificate issuer verified (${cert.issuerOrg || cert.issuerCn || 'trusted CA'}).`,
    '',
    'network',
    { issuer: cert.issuerOrg || cert.issuerCn, ssl_inspection: false }
  );
}

/** Lightweight RFC 5389 STUN Binding Request over UDP to check if outbound UDP media traffic is permitted. */
function buildStunBindingRequest() {
  const buf = Buffer.alloc(20);
  buf.writeUInt16BE(0x0001, 0); // Binding Request
  buf.writeUInt16BE(0x0000, 2); // Message Length = 0
  buf.writeUInt32BE(0x2112A442, 4); // Magic Cookie
  const txId = crypto.randomBytes(12);
  txId.copy(buf, 8);
  return { buf, txId };
}

function sendStunProbe({ host = 'stun.zoom.us', port = 3478, timeoutMs = 2400 } = {}) {
  return new Promise(resolve => {
    let settled = false;
    let socket;
    const started = process.hrtime.bigint();
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.close(); } catch {}
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);
    try {
      socket = dgram.createSocket('udp4');
      const { buf, txId } = buildStunBindingRequest();
      socket.on('error', err => finish({ ok: false, reason: err.code || err.message }));
      socket.on('message', msg => {
        if (msg.length >= 20 && msg.readUInt32BE(4) === 0x2112A442 && msg.subarray(8, 20).equals(txId)) {
          const rttMs = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
          finish({ ok: true, rttMs });
        }
      });
      socket.send(buf, port, host, err => {
        if (err) finish({ ok: false, reason: err.code || err.message });
      });
    } catch (err) {
      finish({ ok: false, reason: err.code || err.message });
    }
  });
}

async function udpMediaProbe({ probe = sendStunProbe } = {}) {
  const res = await probe({ host: 'stun.zoom.us', port: 3478, timeoutMs: 2400 });
  if (res && res.ok) {
    return makeCheck(
      'media-udp',
      'UDP media path (STUN)',
      'pass',
      `UDP media path reachable (${res.rttMs} ms STUN round-trip).`,
      '',
      'network',
      { udp_rtt_ms: res.rttMs, reachable: true }
    );
  }
  // UDP may be blocked by strict corporate firewalls (causing Zoom to fall back to TCP and degrade A/V),
  // or unavailable in isolated sandboxes. Treat explicit timeout/EACCES/EPERM as a soft warning/info.
  const reason = res?.reason || 'blocked';
  const blocked = reason === 'timeout' || reason === 'EACCES' || reason === 'EPERM' || reason === 'EHOSTUNREACH';
  return makeCheck(
    'media-udp',
    'UDP media path (STUN)',
    blocked ? 'warn' : 'info',
    blocked
      ? 'Direct UDP media path did not respond; Zoom may fall back to TCP, which increases audio/video latency.'
      : `UDP media path could not be verified (${reason}).`,
    blocked ? 'Allow outbound UDP ports 3478 and 8801–8810 on your firewall/VPN for optimal Zoom audio and video.' : '',
    'network',
    { reachable: false, reason }
  );
}

module.exports = {
  clockSkewCheck,
  tlsIssuerCheck,
  udpMediaProbe,
  buildStunBindingRequest,
  fetchZoomDateHeader,
  inspectTlsCertificate,
  sendStunProbe,
  KNOWN_PUBLIC_CAS,
  KNOWN_PROXY_VENDORS
};
