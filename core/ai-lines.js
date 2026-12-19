'use strict';
// "AI lines": faint circuit traces that start at the logo's edge (x = 0) and run to the far end of a header.
// Used by both report renderers (summary-pdf.js and summary-html.js) so every report shows the same lines.
// The app and website use the matching SVG files made by scripts/brand/ai_lines.py.

// The four accents, in the order the traces cycle through them.
const HEX = { cyan: '#00E5FF', purple: '#A26BFF', pink: '#FF5FCB', green: '#9DF2CB' };
const HUES = Object.keys(HEX);

function rng(seed) { // mulberry32: small deterministic generator
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Traces for a W x H box. Each trace: { pts: [[x, y], ...], colour: 'cyan' | 'purple' | 'pink' | 'green', node: bool } */
function aiTraces(W, H, { n = 12, seed = 1132, lane = 8 } = {}) {
  const r = rng(seed), cy = H / 2, lanes = [];
  for (let y = lane / 2 + 3; y < H - 3; y += lane) lanes.push(y);
  const out = [];
  for (let i = 0; i < n; i++) {
    const y0 = cy + (i - (n - 1) / 2) * Math.min(1.6, (H * 0.4) / n);
    const y1 = lanes[Math.min(lanes.length - 1, Math.floor(i * lanes.length / n))];
    const run = 8 + r() * 30 + i * 1.5, x2 = run + Math.abs(y1 - y0);
    const long = r() < 0.45 || i === 0 || i === n - 1 || i === Math.floor(n / 2);
    const xe = long ? W : W * (0.2 + r() * 0.6);
    const pts = [[0, y0], [run, y0], [x2, y1]];
    let yy = y1;
    if (r() < 0.5 && xe - x2 > 120) {
      const xj = x2 + 60 + r() * (xe - x2 - 120), y2 = Math.max(3, Math.min(H - 3, yy + (r() < 0.5 ? -lane : lane)));
      pts.push([xj, yy], [xj + Math.abs(y2 - yy), y2]); yy = y2;
    }
    pts.push([xe, yy]);
    out.push({ pts, colour: HUES[i % 4], node: !long });
  }
  return out;
}

// Opacity along the width: strongest at the logo, fading toward the far end.
const fade = (x, W) => { const f = Math.min(1, Math.max(0, x / W)); return f < 0.35 ? 0.42 - (0.26 * f / 0.35) : 0.16 - 0.10 * (f - 0.35) / 0.65; };

/** Inline SVG markup for HTML reports. */
function aiLinesSvg(W, H, opts) {
  const tr = aiTraces(W, H, opts);
  const stop = (id, c) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0"><stop offset="0" stop-color="${c}" stop-opacity=".42"/><stop offset=".35" stop-color="${c}" stop-opacity=".16"/><stop offset="1" stop-color="${c}" stop-opacity=".06"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${HUES.map(h => stop('al-' + h, HEX[h])).join('')}</defs>` +
    tr.map(t => { const g = `url(#al-${t.colour})`, last = t.pts[t.pts.length - 1];
      return `<path d="M${t.pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L')}" fill="none" stroke="${g}" stroke-width=".7" stroke-linejoin="round"/>` +
        (t.node ? `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="1.6" fill="none" stroke="${g}" stroke-width=".7"/>` : ''); }).join('') + '</svg>';
}

module.exports = { aiTraces, aiLinesSvg, fade, HEX };
