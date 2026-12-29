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

const { check: makeCheck } = require('./check-model');

const CLOCK_TLS_ERROR_RE = /CERT_NOT_YET_VALID|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID/i;

function fetchZoomDateHeader(timeout = 4500, signal = null) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(null);
    let settled = false;
    const done = value => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const req = https.request('https://zoom.us/', { method: 'HEAD', timeout }, res => {
      const dateHeader = res.headers?.date || '';
      res.resume();
      const parsed = dateHeader ? Date.parse(dateHeader) : NaN;
      done(Number.isFinite(parsed) ? parsed : null);
    });
    const onAbort = () => { req.destroy(); done(null); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => { req.destroy(); done(null); });
    req.on('error', () => done(null));
    req.end();
  });
}

async function clockSkewCheck({ fetchDate = fetchZoomDateHeader, now = () => Date.now(), tlsReason = '', signal = null } = {}) {
  const remoteMs = await fetchDate(4500, signal);
  if (!Number.isFinite(remoteMs)) {
    if (/CERT_NOT_YET_VALID|CERT_HAS_EXPIRED/i.test(String(tlsReason || ''))) {
      return makeCheck(
        'clock-skew',
        'System clock accuracy',
        'fail',
        `TLS certificate validation rejected (${tlsReason}), which strongly indicates a severely incorrect system clock.`,
        'Enable automatic date and time (NTP) in operating-system settings, then rerun diagnostics.',
        'system',
        { skew_seconds: null, inferred_from_tls: String(tlsReason) }
      );
    }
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

function sendStunSingle({ host = 'stun.zoom.us', port = 3478, timeoutMs = 2400, family = 'udp4', signal = null } = {}) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve({ ok: false, reason: 'cancelled' });
    let settled = false;
    let socket;
    const started = process.hrtime.bigint();
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      try { socket?.close(); } catch {}
      resolve(value);
    };
    const onAbort = () => finish({ ok: false, reason: 'cancelled' });
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      socket = dgram.createSocket(family);
      const { buf, txId } = buildStunBindingRequest();
      socket.on('error', err => finish({ ok: false, reason: err.code || err.message }));
      socket.on('message', msg => {
        if (msg.length >= 20 && msg.readUInt32BE(4) === 0x2112A442 && msg.subarray(8, 20).equals(txId)) {
          const rttMs = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
          finish({ ok: true, rttMs, family });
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

async function sendStunProbe({ host = 'stun.zoom.us', port = 3478, timeoutMs = 2400, signal = null } = {}) {
  const v4 = await sendStunSingle({ host, port, timeoutMs, family: 'udp4', signal });
  if (v4.ok || signal?.aborted) return v4;
  // Fall back to IPv6 UDP for IPv6-only / NAT64 networks when IPv4 is unreachable.
  if (['EAFNOSUPPORT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND'].includes(v4.reason)) {
    const v6 = await sendStunSingle({ host, port, timeoutMs: Math.min(timeoutMs, 1800), family: 'udp6', signal });
    if (v6.ok) return v6;
  }
  return v4;
}

async function udpMediaProbe({ probe = sendStunProbe, signal = null } = {}) {
  const res = await probe({ host: 'stun.zoom.us', port: 3478, timeoutMs: 2400, signal });
  if (res && res.ok) {
    return makeCheck(
      'media-udp',
      'UDP media path (STUN)',
      'pass',
      `UDP media path reachable (${res.rttMs} ms STUN round-trip).`,
      '',
      'network',
      { udp_rtt_ms: res.rttMs, reachable: true, family: res.family || 'udp4' }
    );
  }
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
