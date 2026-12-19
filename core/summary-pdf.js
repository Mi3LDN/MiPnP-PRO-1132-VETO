'use strict';
/** One-page, dependency-free PDF summary on ANSI A (US Letter) landscape.
 *  Layout: charcoal brand header -> readiness banner -> four status cards -> actions table
 *  + items needing attention -> recommended next steps -> footer. Full detail stays in TXT/JSON. */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { aiTraces, colourAt, fade } = require('./ai-lines');
const W_REG=[278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD=[278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const PAGE_W = 792, PAGE_H = 612;
const COL = { // the app's dark theme: charcoal page, flat matte grey panels, four accents
  ink: [0.925, 0.933, 0.949], grey: [0.608, 0.631, 0.675], line: [0.255, 0.271, 0.302], paper: [0.122, 0.129, 0.149], white: [1, 1, 1], dark: [0.078, 0.086, 0.102],
  charcoal: [0.122, 0.129, 0.149], card: [0.173, 0.184, 0.208], card2: [0.212, 0.224, 0.251], rowAlt: [0.192, 0.204, 0.231], panel: [0.173, 0.184, 0.208], silver: [0.91, 0.93, 0.945],
  cyan: [0.0, 0.898, 1.0], purple: [0.635, 0.420, 1.0], pink: [1.0, 0.373, 0.796], mint: [0.616, 0.949, 0.796], orange: [1.0, 0.373, 0.796],
  green: [0.616, 0.949, 0.796], amber: [1.0, 0.761, 0.4], red: [1.0, 0.361, 0.486], muted: [0.608, 0.631, 0.675]
};
// Polished chrome and glossy gold (top to bottom), matched to the approved logo and shared with the app and website.
const CHROME = [[1, 1, 1], [0.933, 0.941, 0.949], [0.541, 0.573, 0.608], [0.851, 0.867, 0.882], [1, 1, 1], [0.698, 0.722, 0.749]];
const GOLD = [[1, 0.965, 0.784], [1, 0.839, 0.349], [0.780, 0.518, 0.055], [0.969, 0.761, 0.235], [1, 0.941, 0.635]];

function ascii(v) { return String(v ?? '').normalize('NFKD').replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u2192/g, '->').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim(); }
function esc(v) { return ascii(v).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
function width(s, size, bold = false) { const t = bold ? W_BOLD : W_REG; let w = 0; for (const ch of ascii(s)) w += t[ch.charCodeAt(0) - 32] ?? 556; return w * size / 1000; }
function fit(s, size, max, bold = false) { let t = ascii(s); if (width(t, size, bold) <= max) return t; while (t.length > 1 && width(t + '...', size, bold) > max) t = t.slice(0, -1); return t.trimEnd() + '...'; }
function wrap(s, size, max, lines, bold = false) {
  const words = ascii(s).split(' '); const out = []; let cur = '';
  for (const w of words) { const next = cur ? cur + ' ' + w : w; if (width(next, size, bold) <= max) cur = next; else { if (cur) out.push(cur); cur = w; } if (out.length === lines) break; }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && words.join(' ').length > out.join(' ').length) out[lines - 1] = fit(out[lines - 1] + ' ' + words.slice(out.join(' ').split(' ').length).join(' '), size, max, bold);
  return out.slice(0, lines);
}
const tone = s => ['pass', 'passed', 'ready'].includes(String(s).toLowerCase()) ? 'pass'
  : ['fail', 'failed', 'incomplete'].includes(String(s).toLowerCase()) ? 'fail'
  : ['warn', 'warning', 'deferred', 'needs attention', 'cancelled'].includes(String(s).toLowerCase()) ? 'warn' : 'none';
const toneColour = t => ({ pass: COL.green, warn: COL.amber, fail: COL.red })[t] || COL.muted;
const readinessColour = n => n === 100 ? COL.green : n >= 75 ? COL.amber : COL.red;
const statusWord = s => ({ passed: 'Passed', pass: 'Passed', warning: 'Warning', warn: 'Warning', failed: 'Failed', fail: 'Failed', deferred: 'Deferred', skipped: 'Skipped', info: 'Info', running: 'Running' })[s] || ascii(s);
function clock(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '--:--:--' : d.toISOString().slice(11, 19); }
function duration(a, b) { const ms = new Date(b) - new Date(a); if (!Number.isFinite(ms) || ms < 0) return 'Unknown'; const s = Math.round(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }

/** Minimal PNG decoder (8-bit RGBA/RGB, non-interlaced) so the logo keeps its transparent corners. */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Logo is not a PNG.');
  let pos = 8, w = 0, h = 0, type = 6; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12] !== 0 || ![2, 6].includes(type)) throw new Error('Unsupported PNG.'); }
    if (name === 'IDAT') idat.push(data); if (name === 'IEND') break; pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), out = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0, b = prev ? prev[i] : 0, c = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = v & 255;
    }
  }
  const rgb = Buffer.alloc(w * h * 3), alpha = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = px[i * bpp]; rgb[i * 3 + 1] = px[i * bpp + 1]; rgb[i * 3 + 2] = px[i * bpp + 2]; alpha[i] = bpp === 4 ? px[i * bpp + 3] : 255; }
  return { w, h, rgb, alpha };
}

function pdfSummary(report, options = {}) {
  const ops = [];
  const c = v => v.map(x => Number(x).toFixed(3)).join(' ');
  const Y = t => PAGE_H - t; // top-down layout helper
  const fill = col => ops.push(`${c(col)} rg`), stroke = col => ops.push(`${c(col)} RG`);
  function rrect(x, top, w, h, r, col, strokeCol = null, lw = 0.8) {
    const y = Y(top + h), k = 0.5523 * r;
    ops.push(`${x + r} ${y} m ${x + w - r} ${y} l ${x + w - r + k} ${y} ${x + w} ${y + r - k} ${x + w} ${y + r} c ${x + w} ${y + h - r} l ${x + w} ${y + h - r + k} ${x + w - r + k} ${y + h} ${x + w - r} ${y + h} c ${x + r} ${y + h} l ${x + r - k} ${y + h} ${x} ${y + h - r + k} ${x} ${y + h - r} c ${x} ${y + r} l ${x} ${y + r - k} ${x + r - k} ${y} ${x + r} ${y} c h`);
    if (col) fill(col); if (strokeCol) { stroke(strokeCol); ops.push(`${lw} w`); }
    ops.push(col && strokeCol ? 'B' : col ? 'f' : 'S');
  }
  const rect = (x, top, w, h, col) => { fill(col); ops.push(`${x} ${Y(top + h)} ${w} ${h} re f`); };
  const hline = (x1, x2, top, col, lw = 0.6) => { stroke(col); ops.push(`${lw} w ${x1} ${Y(top)} m ${x2} ${Y(top)} l S`); };
  function text(x, base, s, size, col, bold = false, align = 'left', spacing = 0) {
    const t = ascii(s); let xx = x; const w = width(t, size, bold) + spacing * Math.max(0, t.length - 1);
    if (align === 'right') xx = x - w; if (align === 'center') xx = x - w / 2;
    fill(col); ops.push(`BT /${bold ? 'FB' : 'FR'} ${size} Tf ${spacing ? spacing + ' Tc ' : ''}1 0 0 1 ${xx.toFixed(2)} ${Y(base).toFixed(2)} Tm (${esc(t)}) Tj ${spacing ? '0 Tc ' : ''}ET`);
    return w;
  }
  // Metallic text: dark shadow, then the glyphs used as a clip for a vertical chrome/gold gradient.
  function metal(x, base, s, size, shading) {
    const t = ascii(s), w = width(t, size, true);
    fill([0.02, 0.02, 0.03]); ops.push(`BT /FB ${size} Tf 1 0 0 1 ${(x + 0.6).toFixed(2)} ${(Y(base) - 1.6).toFixed(2)} Tm (${esc(t)}) Tj ET`);
    // dark outline, as in the logo lettering
    // q/Q keeps the outline mode, colour and width from leaking into later text
    ops.push(`q 0.040 0.040 0.050 RG ${(size * 0.06).toFixed(2)} w 1 j BT 1 Tr /FB ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${Y(base).toFixed(2)} Tm (${esc(t)}) Tj ET Q`);
    ops.push(`q BT 7 Tr /FB ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${Y(base).toFixed(2)} Tm (${esc(t)}) Tj ET 1 0 0 ${(size * 0.78).toFixed(2)} 0 ${(Y(base) - size * 0.04).toFixed(2)} cm /${shading} sh Q`);
    return w;
  }
  // Round status icon: green tick, amber !, red x, grey dash. Dark glyph on a coloured disc, as in the app.
  function statusIcon(cx, cyTop, r, t) {
    const cy = Y(cyTop), k = 0.5523 * r;
    fill(toneColour(t)); ops.push(`${cx + r} ${cy} m ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} c ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} c ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} c ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} c f`);
    stroke(COL.dark); ops.push(`${(r * 0.28).toFixed(2)} w 1 J 1 j`);
    if (t === 'pass') ops.push(`${cx - r * 0.45} ${cy} m ${cx - r * 0.12} ${cy - r * 0.35} l ${cx + r * 0.48} ${cy + r * 0.38} l S`);
    else if (t === 'fail') ops.push(`${cx - r * 0.38} ${cy - r * 0.38} m ${cx + r * 0.38} ${cy + r * 0.38} l S ${cx - r * 0.38} ${cy + r * 0.38} m ${cx + r * 0.38} ${cy - r * 0.38} l S`);
    else if (t === 'warn') ops.push(`${cx} ${cy + r * 0.5} m ${cx} ${cy - r * 0.08} l S ${cx} ${cy - r * 0.42} m ${cx} ${cy - r * 0.43} l S`);
    else ops.push(`${cx - r * 0.42} ${cy} m ${cx + r * 0.42} ${cy} l S`);
    ops.push('0 J 0 j');
  }
  // Line icons for section headers (24-unit grid, drawn in gold).
  function icon(name, x, top, s, col = COL.cyan) {
    const k = s / 24, P = (px, py) => `${(x + px * k).toFixed(2)} ${(Y(top + py * k)).toFixed(2)}`;
    stroke(col); ops.push(`${(1.9 * k).toFixed(2)} w 1 J 1 j`);
    const paths = {
      chart: [`${P(4, 20)} m ${P(4, 13)} l`, `${P(10, 20)} m ${P(10, 8)} l`, `${P(16, 20)} m ${P(16, 11)} l`, `${P(21, 20)} m ${P(21, 4)} l`],
      monitor: [`${P(3, 4)} m ${P(21, 4)} l ${P(21, 16)} l ${P(3, 16)} l h`, `${P(9, 20)} m ${P(15, 20)} l`, `${P(12, 16)} m ${P(12, 20)} l`],
      video: [`${P(2, 6)} m ${P(16, 6)} l ${P(16, 18)} l ${P(2, 18)} l h`, `${P(16, 10)} m ${P(22, 6)} l ${P(22, 18)} l ${P(16, 14)} l`],
      wifi: [`${P(2, 9)} m ${P(12, 1)} ${P(12, 1)} ${P(22, 9)} c`, `${P(5.5, 13)} m ${P(12, 7)} ${P(12, 7)} ${P(18.5, 13)} c`, `${P(9, 17)} m ${P(12, 14)} ${P(12, 14)} ${P(15, 17)} c`, `${P(12, 21)} m ${P(12, 21.1)} l`],
      list: [`${P(8, 6)} m ${P(21, 6)} l`, `${P(8, 12)} m ${P(21, 12)} l`, `${P(8, 18)} m ${P(21, 18)} l`, `${P(3, 6)} m ${P(3.1, 6)} l`, `${P(3, 12)} m ${P(3.1, 12)} l`, `${P(3, 18)} m ${P(3.1, 18)} l`],
      alert: [`${P(12, 3)} m ${P(22, 20)} l ${P(2, 20)} l h`, `${P(12, 9)} m ${P(12, 14)} l`, `${P(12, 17)} m ${P(12, 17.1)} l`],
      target: [`${P(12, 2)} m ${P(22, 2)} ${P(22, 22)} ${P(12, 22)} c ${P(2, 22)} ${P(2, 2)} ${P(12, 2)} c`, `${P(12, 7)} m ${P(17, 7)} ${P(17, 17)} ${P(12, 17)} c ${P(7, 17)} ${P(7, 7)} ${P(12, 7)} c`, `${P(12, 12)} m ${P(12.1, 12)} l`]
    };
    for (const p of paths[name] || []) ops.push(p + ' S');
    ops.push('0 J 0 j');
  }
  function sectionHead(x, top, w, title, ic) {
    rrect(x, top, w, 24, 6, COL.card2); rect(x, top + 18, w, 6, COL.card2);
    icon(ic, x + 9, top + 4, 15); text(x + 31, top + 16, title, 10.5, COL.white, true);
  }

  const tasks = (report.tasks || []).filter(t => t && t.status !== 'running');
  const checks = report.checks || [], changes = report.changes || [], deferred = report.deferred || [];
  const checkById = id => checks.find(x => x.id === id);
  const outcome = ascii(report.outcome || 'Incomplete');
  const score = Number.isFinite(report.readiness_score) ? report.readiness_score : null;
  // report.meeting is what was seen before closing Zoom; whether Zoom was then closed comes from the recorded change.
  const zoomClosed = changes.some(c => c && c.action === 'Zoom closed for recovery');
  const meetingWord = !report.meeting ? 'Zoom not running'
    : report.meeting.checked === false ? (zoomClosed ? 'Not checked - Zoom closed' : 'Not checked - left open')
    : report.meeting.in_meeting ? (zoomClosed ? 'Ended at your request' : 'In progress - left open') : 'None detected';
  const meetingTone = report.meeting && (report.meeting.in_meeting || report.meeting.checked === false) && !zoomClosed ? 'warn' : 'pass';
  const passedChecks = checks.filter(x => x.status === 'pass').length, warnChecks = checks.filter(x => x.status === 'warn' || x.status === 'fail').length;

  // ---- page + header band
  rect(0, 0, PAGE_W, PAGE_H, COL.paper);
  rect(0, 0, PAGE_W, 112, COL.charcoal);
  { // spectrum rule under the band: cyan -> purple -> pink -> pastel green
    const stops = [COL.cyan, COL.purple, COL.pink, COL.mint], n = 198;
    for (let i = 0; i < n; i++) { const f = i / (n - 1) * 3, a = Math.min(2, Math.floor(f)), u = f - a;
      rect(i * PAGE_W / n, 112, PAGE_W / n + 0.3, 3, stops[a].map((v, j) => v + (stops[a + 1][j] - v) * u)); }
  }
  // AI lines: faint traces from the logo's edge across the header band (opacity simulated by mixing
  // the line colour into the band colour, so no transparency groups are needed).
  {
    const X0 = 120, W = PAGE_W - X0, H = 112;
    const mix = (col, a) => COL.charcoal.map((b, i) => b + (col[i] - b) * a);
    ops.push('0.55 w 1 j 1 J');
    const dot = (x, y, r, col) => { const k = 0.5523 * r, cx = X0 + x, cy = Y(y); fill(col);
      ops.push(`${cx + r} ${cy} m ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} c ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} c ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} c ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} c f`); };
    for (const t of aiTraces(W, H, { n: 12, seed: 1132, lane: 8 })) {
      // every trace runs through all four accents, each starting from its own one
      const at = x => mix(colourAt(t, x, 8), fade(x, W));
      for (let k = 1; k < t.pts.length; k++) {
        const [ax, ay] = t.pts[k - 1], [bx, by] = t.pts[k], steps = Math.max(1, Math.ceil(Math.abs(bx - ax) / 10));
        for (let j = 0; j < steps; j++) {   // short pieces so the colour can change along the line
          const x1 = ax + (bx - ax) * j / steps, y1 = ay + (by - ay) * j / steps, x2 = ax + (bx - ax) * (j + 1) / steps, y2 = ay + (by - ay) * (j + 1) / steps;
          stroke(at((x1 + x2) / 2)); ops.push(`${(X0 + x1).toFixed(1)} ${Y(y1).toFixed(1)} m ${(X0 + x2).toFixed(1)} ${Y(y2).toFixed(1)} l S`);
        }
      }
      const s0 = t.pts[0], e = t.pts[t.pts.length - 1];
      if (t.dotStart) dot(s0[0], s0[1], 1.5, at(s0[0]));
      if (t.dotEnd) dot(e[0], e[1], 1.5, at(e[0]));
    }
    ops.push('0 J 0 j');
  }
  ops.push(`q 92 0 0 92 26 ${Y(102)} cm /Logo Do Q`);
  // Main heading: the logo carries the brand; the report title is the headline.
  // Flat heading, no effects: "Summary" white, "Diagnostics Report" orange.
  const hw = text(134, 56, 'Summary', 26, COL.white, true); const hw2 = text(134 + hw + 8, 56, 'Diagnostics Report', 26, COL.orange, true);
  text(134, 92, `Local-first report  |  Run ${String(report.run_id || 'unknown').slice(0, 8).toUpperCase()}  |  Full task history in the TXT and JSON files`, 8, COL.muted);
  // readiness banner
  const ot = tone(outcome);
  rrect(512, 22, 254, 66, 10, COL.card);
  statusIcon(540, 55, 15, score === 100 ? 'pass' : ot === 'pass' ? 'warn' : ot);
  text(562, 44, 'SESSION READINESS', 8.5, COL.muted, true, 'left', 1.2);
  text(562, 66, fit(outcome, 15, 132, true), 15, toneColour(score === 100 ? 'pass' : ot === 'pass' ? 'warn' : ot), true);
  text(752, 66, score === null ? 'N/A' : `${score}/100`, 15, score === null ? COL.muted : readinessColour(score), true, 'right');
  text(752, 44, 'SCORE', 8.5, COL.muted, true, 'right', 1.2);
  const explain = report.error ? `Run incomplete: ${report.error}` : outcome === 'Ready' ? 'Diagnostics completed. No outstanding items were found in the measured checks.' : `Diagnostics completed with ${warnChecks + deferred.length} item(s) to review below.`;
  text(26, 133, fit(explain, 9.5, 740), 9.5, COL.ink);

  // ---- four cards
  const cards = [
    ['Run Summary', 'chart', [
      ['Result', outcome, tone(outcome)], ['Readiness', score === null ? 'Not measured' : `${score}/100`, score === null ? 'none' : score === 100 ? 'pass' : score >= 75 ? 'warn' : 'fail'],
      ['Started', `${String(report.started_at || '').slice(0, 10)} ${clock(report.started_at)} UTC`, null], ['Duration', duration(report.started_at, report.finished_at), null],
      ['Checks', `${checks.length} (${passedChecks} passed, ${warnChecks} to review)`, warnChecks ? 'warn' : checks.length ? 'pass' : 'none']]],
    ['System Overview', 'monitor', [
      ['OS', report.system?.os || 'Unknown', null], ['Processor', report.system?.processor || report.system?.device || report.system?.arch || 'Unknown', null],
      ['Memory', report.system?.memoryGb ? `${report.system.memoryGb} GB` : 'Unknown', checkById('memory')?.status || null], ['Storage', checkById('storage')?.detail || 'Not measured', checkById('storage')?.status || null],
      ['Power', checkById('power')?.detail || 'Not measured', checkById('power')?.status || null]]],
    ['Zoom Status', 'video', [
      ['Client', report.zoom?.installed ? `Installed${report.zoom.version ? ` (v${report.zoom.version})` : ''}` : 'Not detected', report.zoom?.installed ? 'pass' : 'warn'],
      ['Updates', report.zoom?.update?.status === 'current' ? 'Current' : report.zoom?.update?.status === 'update-available' ? `v${report.zoom.update.latestVersion} available` : 'Not verified', checkById('zoom-update')?.status || 'none'],
      ['Closed first', statusWord(tasks.find(t => t.id === 'close-zoom')?.status || 'skipped'), tasks.find(t => t.id === 'close-zoom')?.status || 'none'],
      ['Meeting', meetingWord, meetingTone],
      ['Cache', checkById('cache')?.detail || 'Not measured', checkById('cache')?.status || null]]],
    ['Network & Media', 'wifi', [
      ['DNS', checkById('dns')?.status === 'pass' ? 'Resolving' : checkById('dns') ? 'Failed' : 'Not measured', checkById('dns')?.status || 'none'],
      ['Secure link', checkById('secure')?.status === 'pass' ? 'zoom.us verified' : checkById('secure') ? 'Failed' : 'Not measured', checkById('secure')?.status || 'none'],
      ['Latency', report.network_quality?.latency_ms != null ? `${report.network_quality.latency_ms} ms (jitter ${report.network_quality.jitter_ms} ms)` : 'Not measured', checkById('latency')?.status || 'none'],
      ['Download', report.network_quality?.download_mbps != null ? `${report.network_quality.download_mbps} Mbps` : 'Not measured', checkById('bandwidth')?.status || 'none'],
      ['Devices', (() => { const d = report.device_tests || {}; const k = ['camera', 'mic', 'speaker'].filter(x => d[x]); if (!k.length) return 'Not tested yet'; const bad = k.filter(x => d[x].status === 'fail'); return bad.length ? `Problem: ${bad.map(x => x === 'mic' ? 'microphone' : x).join(', ')}` : `${k.length}/3 tested OK`; })(),
        (() => { const d = report.device_tests || {}; const k = ['camera', 'mic', 'speaker'].filter(x => d[x]); return !k.length ? 'none' : k.some(x => d[x].status === 'fail') ? 'fail' : 'pass'; })()]]]
  ];
  const cw = (PAGE_W - 52 - 3 * 12) / 4;
  cards.forEach(([title, ic, rows], i) => {
    const cx = 26 + i * (cw + 12), top = 146;
    rrect(cx, top, cw, 132, 6, COL.card); sectionHead(cx, top, cw, title, ic);
    rows.forEach(([label, value, st], r) => {
      const base = top + 42 + r * 19;
      if (r) hline(cx + 8, cx + cw - 8, base - 12.5, COL.line, 0.5);
      text(cx + 9, base, label, 7.6, COL.grey, true);
      const t = st ? tone(st) : null, vx = cx + 62, room = cw - 62 - (t ? 22 : 9);
      const strong = Boolean(t && t !== 'none');
      text(vx, base, fit(value, 7.6, room, strong), 7.6, strong ? toneColour(t) : COL.ink, strong);
      if (t) statusIcon(cx + cw - 13, base - 2.6, 5.2, t);
    });
  });

  // ---- actions performed table
  const tx = 26, tw = 446, ttop = 292, th = 178;
  rrect(tx, ttop, tw, th, 6, COL.card); sectionHead(tx, ttop, tw, 'Actions Performed', 'list');
  rect(tx, ttop + 24, tw, 17, COL.rowAlt);
  text(tx + 10, ttop + 36.5, 'TIME (UTC)', 7.2, COL.grey, true); text(tx + 70, ttop + 36.5, 'TASK', 7.2, COL.grey, true); text(tx + tw - 74, ttop + 36.5, 'RESULT', 7.2, COL.grey, true);
  const main = tasks.filter(t => !/^(health-|post-health-)/.test(String(t.id)) && t.status !== 'skipped');
  // Show what was actually done first: problems, then changes (non read-only steps), then routine checks; keep run order.
  const rank = t => t.status === 'failed' ? 0 : ['warning', 'deferred'].includes(t.status) ? 1 : t.risk && t.risk !== 'read-only' ? 2 : 3;
  const rows = main.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).slice(0, 9).sort((a, b) => a.i - b.i).map(x => x.t);
  rows.forEach((t, i) => {
    const base = ttop + 54 + i * 13.4;
    if (i % 2) rect(tx, base - 9.6, tw, 13.4, COL.rowAlt);
    text(tx + 10, base, clock(t.started_at), 7.6, COL.grey);
    text(tx + 70, base, fit(t.label, 7.8, tw - 160), 7.8, COL.ink, true);
    statusIcon(tx + tw - 80, base - 2.7, 4.6, tone(t.status)); text(tx + tw - 72, base, statusWord(t.status), 7.6, toneColour(tone(t.status)), true);
  });
  if (!rows.length) text(tx + 10, ttop + 56, 'No actions were recorded.', 8, COL.grey);
  const hidden = main.length - rows.length + tasks.filter(t => t.status === 'skipped').length;
  if (hidden > 0) text(tx + 10, ttop + th - 6, `+ ${hidden} more task(s) (including skipped steps) in the TXT / JSON files.`, 7, COL.grey);

  // ---- items requiring attention
  const ax = 484, aw = PAGE_W - 26 - ax;
  rrect(ax, ttop, aw, th, 6, COL.card); sectionHead(ax, ttop, aw, 'Items Requiring Attention', 'alert');
  const items = [
    ...checks.filter(x => x.status === 'fail').map(x => ({ t: 'fail', title: x.name, detail: x.detail })),
    ...tasks.filter(x => x.status === 'failed' && !/^(health-|post-health-)/.test(x.id)).map(x => ({ t: 'fail', title: x.label, detail: x.detail })),
    ...checks.filter(x => x.status === 'warn').map(x => ({ t: 'warn', title: x.name, detail: x.detail })),
    ...tasks.filter(x => x.status === 'warning' && !/^(health-|post-health-)/.test(x.id)).map(x => ({ t: 'warn', title: x.label, detail: x.detail })),
    ...deferred.map(d => ({ t: 'warn', title: 'Deferred', detail: d }))
  ];
  const seen = new Set(), uniq = items.filter(i => { const k = ascii(i.title + i.detail); if (seen.has(k)) return false; seen.add(k); return true; });
  if (!uniq.length) { statusIcon(ax + 22, ttop + 50, 9, 'pass'); text(ax + 38, ttop + 53, 'Nothing needs attention.', 9.5, COL.green, true); text(ax + 38, ttop + 66, 'All measured checks passed.', 8, COL.grey); }
  uniq.slice(0, 4).forEach((it, i) => {
    const top = ttop + 32 + i * 35;
    if (i) hline(ax + 10, ax + aw - 10, top - 3, COL.line, 0.5);
    statusIcon(ax + 19, top + 12, 8, it.t);
    text(ax + 34, top + 11, fit(it.title, 8.6, aw - 122, true), 8.6, COL.ink, true);
    wrap(it.detail || '', 7.4, aw - 46, 2).forEach((l, j) => text(ax + 34, top + 21 + j * 9, l, 7.4, COL.grey));
    const tag = it.t === 'fail' ? 'Failed' : 'Warning', tw2 = width(tag, 7.4, true) + 14;
    rrect(ax + aw - 10 - tw2, top + 3, tw2, 12, 6, it.t === 'fail' ? [0.29, 0.16, 0.20] : [0.29, 0.25, 0.17], toneColour(it.t), 0.6);
    text(ax + aw - 10 - tw2 / 2, top + 11.6, tag, 7.4, toneColour(it.t), true, 'center');
  });
  if (uniq.length > 4) text(ax + 10, ttop + th - 6, `+ ${uniq.length - 4} more in the TXT / JSON files.`, 7, COL.grey);

  // ---- recommended next steps
  const recs = [...new Set([
    ...checks.filter(x => ['fail', 'warn'].includes(x.status) && x.recommendation).map(x => ascii(x.recommendation)),
    ...(deferred.length ? ['Review the deferred items above, then run the recovery again.'] : [])
  ])];
  const badDevices = ['camera', 'mic', 'speaker'].filter(k => report.device_tests?.[k]?.status === 'fail').map(k => k === 'mic' ? 'microphone' : k);
  if (badDevices.length) recs.push(`Fix the ${badDevices.join(' and ')} (connected, selected in Zoom, allowed in privacy settings), then test again.`);
  // "No action needed" only for a Ready result; anything else points at the items that need attention.
  if (outcome === 'Ready') { if (!recs.length) recs.push('No action needed. Join your Zoom meeting as normal.'); }
  else if (!recs.some(r => /^Review the /.test(r))) recs.unshift('Review the items marked for attention above, then run the recovery again.');
  if (recs.length < 3) recs.push('Re-run diagnostics after any change to confirm a Ready status.');
  if (recs.length < 3 && score !== 100) recs.push('Keep this report in case Zoom Support asks for it.');
  const rtop = 482, rh = 94;
  rrect(26, rtop, PAGE_W - 52, rh, 6, COL.card);
  rrect(26, rtop, PAGE_W - 52, 22, 6, COL.card2); rect(26, rtop + 16, PAGE_W - 52, 6, COL.card2);
  icon('target', 35, rtop + 4, 14, COL.cyan); text(56, rtop + 15, 'Recommended Next Steps', 10.5, COL.white, true);
  const colW = (PAGE_W - 52) / 3;
  recs.slice(0, 3).forEach((r, i) => {
    const cx = 26 + i * colW;
    if (i) { stroke(COL.line); ops.push(`0.6 w ${cx} ${Y(rtop + 32)} m ${cx} ${Y(rtop + rh - 10)} l S`); }
    const k = 0.5523 * 11, ccx = cx + 24, ccy = Y(rtop + 50);
    fill(COL.green); ops.push(`${ccx + 11} ${ccy} m ${ccx + 11} ${ccy + k} ${ccx + k} ${ccy + 11} ${ccx} ${ccy + 11} c ${ccx - k} ${ccy + 11} ${ccx - 11} ${ccy + k} ${ccx - 11} ${ccy} c ${ccx - 11} ${ccy - k} ${ccx - k} ${ccy - 11} ${ccx} ${ccy - 11} c ${ccx + k} ${ccy - 11} ${ccx + 11} ${ccy - k} ${ccx + 11} ${ccy} c f`);
    text(ccx, rtop + 53.5, String(i + 1), 11, COL.dark, true, 'center');
    wrap(r, 8.4, colW - 58, 4).forEach((l, j) => text(cx + 44, rtop + 41 + j * 11, l, 8.4, COL.ink));
  });

  // ---- footer
  hline(26, PAGE_W - 26, 588, COL.line, 1);
  text(26, 601, fit(`Report ID: ${report.run_id || 'unknown'}   |   Generated: ${String(report.finished_at || report.started_at || '').slice(0, 10)} ${clock(report.finished_at || report.started_at)} UTC   |   Device: ${report.system?.os || 'Unknown'}`, 7.6, 560), 7.6, COL.grey);
  const fw = width('MiPnP+', 8, true); text(PAGE_W - 26 - width('PRO  |  1132 VETO', 8, true) - fw - 4, 601, 'MiPnP+', 8, COL.grey, true); text(PAGE_W - 26, 601, 'PRO  |  1132 VETO', 8, COL.green, true, 'right');

  // ---- assemble PDF objects
  const objects = []; const add = o => (objects.push(Buffer.isBuffer(o) ? o : Buffer.from(o, 'latin1')), objects.length);
  const stream = (dict, data) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);
  const cat = add(''), pages = add('');
  const fr = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fb = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const png = decodePng(fs.readFileSync(options.logoPath || path.join(__dirname, '..', 'assets', 'report-logo.png')));
  const smask = add(stream(`/Type /XObject /Subtype /Image /Width ${png.w} /Height ${png.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, zlib.deflateSync(png.alpha)));
  const logo = add(stream(`/Type /XObject /Subtype /Image /Width ${png.w} /Height ${png.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${smask} 0 R /Filter /FlateDecode`, zlib.deflateSync(png.rgb)));
  const shading = stops => {
    const fns = []; for (let i = 0; i < stops.length - 1; i++) fns.push(`<< /FunctionType 2 /Domain [0 1] /C0 [${c(stops[i])}] /C1 [${c(stops[i + 1])}] /N 1 >>`);
    const bounds = Array.from({ length: stops.length - 2 }, (_, i) => ((i + 1) / (stops.length - 1)).toFixed(3)).join(' ');
    const enc = Array(stops.length - 1).fill('0 1').join(' ');
    // Coords run top (0,1) to bottom (0,0) so the bright stop sits at the top of the letters.
    return add(`<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 1 0 0] /Extend [true true] /Function << /FunctionType 3 /Domain [0 1] /Functions [${fns.join(' ')}] /Bounds [${bounds}] /Encode [${enc}] >> >>`);
  };
  const shC = shading(CHROME), shG = shading(GOLD);
  const body = Buffer.from(ops.join('\n') + '\n', 'latin1');
  const content = add(stream('/Filter /FlateDecode', zlib.deflateSync(body)));
  const page = add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /FR ${fr} 0 R /FB ${fb} 0 R >> /XObject << /Logo ${logo} 0 R >> /Shading << /ShC ${shC} 0 R /ShG ${shG} 0 R >> >> /Contents ${content} 0 R >>`);
  objects[cat - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
  objects[pages - 1] = Buffer.from(`<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  const output = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')]; let offset = output[0].length; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(offset); const ob = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), objects[i], Buffer.from('\nendobj\n', 'latin1')]); output.push(ob); offset += ob.length; }
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) xref.push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  xref.push(`trailer\n<< /Size ${objects.length + 1} /Root ${cat} 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
  output.push(Buffer.from(xref.join(''), 'latin1'));
  return Buffer.concat(output);
}
module.exports = { pdfSummary, decodePng, width };
