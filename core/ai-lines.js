'use strict';
// "AI lines": faint circuit traces that start at the logo's edge (x = 0) and run toward the far end of a header,
// drawn like a circuit board: straight runs, angled jogs between lanes, round dot terminals, and a few loose
// segments with a dot at each end. Every trace carries all four accents (cyan, purple, pink, pastel green) as its
// own gradient, each trace starting from a different accent, so the whole bundle mixes all four.
// One source for everything: the app/website SVGs (scripts/brand/ai-lines.js) and both PDF renderers.

const HEX = { cyan: '#00E5FF', purple: '#A26BFF', pink: '#FF5FCB', green: '#9DF2CB' };
const HUES = Object.keys(HEX);
const RGB = Object.fromEntries(HUES.map(h => [h, [1, 3, 5].map(i => parseInt(HEX[h].slice(i, i + 2), 16) / 255)]));
const SLOPE = 1.7; // jog: horizontal distance per unit of vertical change

function rng(seed) { // mulberry32: small deterministic generator
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Traces for a W x H box.
 *  Each trace: { pts: [[x, y], ...], hue: 0-3 (first accent of its gradient), dotStart, dotEnd, fromLogo } */
function aiTraces(W, H, { n = 12, seed = 1132, lane = 8, loose = 5 } = {}) {
  const r = rng(seed), lanes = [];
  for (let y = lane / 2 + 2; y < H - 2; y += lane) lanes.push(y);
  const L = lanes.length, cy = H / 2, gap = Math.min(lane * 0.32, (H * 0.4) / n), out = [];
  const jog = (pts, x, from, to) => { pts.push([x, lanes[from]], [x + Math.abs(lanes[to] - lanes[from]) * SLOPE, lanes[to]]); };
  for (let i = 0; i < n; i++) {
    // leave the logo in a tight bundle, then fan out to a lane
    const y0 = cy + (i - (n - 1) / 2) * gap;
    let li = Math.min(L - 1, Math.floor((i + 0.5) * L / n));
    const run = lane * (0.8 + r() * 3) + i * lane * 0.15;
    const pts = [[0, y0], [run, y0], [run + Math.abs(lanes[li] - y0) * SLOPE, lanes[li]]];
    const long = r() < 0.5 || i === 0 || i === n - 1 || i === Math.floor(n / 2);
    const xe = long ? W : W * (0.18 + r() * 0.62);
    let x = pts[2][0];
    for (let k = 0; k < 2 && r() < 0.65; k++) { // up to two more jogs along the way
      const nx = x + lane * 6 + r() * Math.max(1, (xe - x) * 0.55);
      const to = Math.max(0, Math.min(L - 1, li + (r() < 0.5 ? -1 : 1) * (r() < 0.75 ? 1 : 2)));
      if (to === li || nx + Math.abs(lanes[to] - lanes[li]) * SLOPE + lane * 3 > xe) break;
      jog(pts, nx, li, to); li = to; x = pts[pts.length - 1][0];
    }
    pts.push([xe, lanes[li]]);
    out.push({ pts, hue: i % 4, dotStart: false, dotEnd: !long, fromLogo: true });
  }
  for (let j = 0; j < loose; j++) { // loose segments with a dot at both ends, like components on a board
    let li = Math.floor(r() * L);
    const x0 = W * (0.1 + r() * 0.7), len = lane * (5 + r() * 22);
    const pts = [[x0, lanes[li]]];
    if (r() < 0.6) {
      const to = Math.max(0, Math.min(L - 1, li + (r() < 0.5 ? -1 : 1)));
      if (to !== li) { const xm = x0 + len * (0.3 + r() * 0.3); pts.push([xm, lanes[li]], [xm + Math.abs(lanes[to] - lanes[li]) * SLOPE, lanes[to]]); li = to; }
    }
    pts.push([Math.min(W - lane, pts[pts.length - 1][0] + len * 0.6), lanes[li]]);
    out.push({ pts, hue: (n + j) % 4, dotStart: true, dotEnd: true, fromLogo: false });
  }
  return out;
}

const extent = t => { const xs = t.pts.map(p => p[0]); return [Math.min(...xs), Math.max(...xs)]; };
/** The trace's four stops, rotated so each trace starts from its own accent. */
const stopsFor = t => [0, 1, 2, 3].map(k => HUES[(t.hue + k) % 4]);
/** Length over which a trace runs through all four accents; the gradient then mirrors back, so long traces show every colour. */
const period = (t, lane) => Math.min(Math.max(1, extent(t)[1] - extent(t)[0]), lane * 60);
/** Colour [r, g, b] (0-1) of a trace at x, along its four-accent gradient. */
function colourAt(t, x, lane = 8) {
  const a = extent(t)[0], P = period(t, lane), q = Math.max(0, x - a) / P % 2, f = (q > 1 ? 2 - q : q) * 3;
  const s = stopsFor(t), i = Math.min(2, Math.floor(f)), u = f - i;
  return RGB[s[i]].map((v, j) => v + (RGB[s[i + 1]][j] - v) * u);
}
// Opacity along the width: strongest at the logo, fading toward the far end.
const fade = (x, W) => { const f = Math.min(1, Math.max(0, x / W)); return f < 0.35 ? 0.6 - (0.32 * f / 0.35) : 0.28 - 0.16 * (f - 0.35) / 0.65; };

/** Complete SVG markup. Used for the app/website files and inline in HTML reports. */
function aiLinesSvg(W, H, { traces = {}, stroke = 1.2, dot = 2, id = 'al', mirror = false, opacity = 1, pulses = 0, slice = false } = {}) {
  const tr = aiTraces(W, H, traces), lane = traces.lane || 8;
  const defs = tr.map((t, k) => { const a = extent(t)[0];
    return `<linearGradient id="${id}${k}" gradientUnits="userSpaceOnUse" spreadMethod="reflect" x1="${a.toFixed(1)}" y1="0" x2="${(a + period(t, lane)).toFixed(1)}" y2="0">` +
      stopsFor(t).map((h, i) => `<stop offset="${i / 3}" stop-color="${HEX[h]}"/>`).join('') + '</linearGradient>'; }).join('');
  // the fade is a mask, so every colour fades evenly from the logo outward
  const mask = `<linearGradient id="${id}f" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="${fade(0, W)}"/><stop offset=".35" stop-color="#fff" stop-opacity="${fade(W * 0.35, W).toFixed(2)}"/><stop offset="1" stop-color="#fff" stop-opacity="${fade(W, W).toFixed(2)}"/></linearGradient>` +
    `<mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}f)"/></mask>`;
  const d = t => 'M' + t.pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
  const body = tr.map((t, k) => { const g = `url(#${id}${k})`, a = t.pts[0], z = t.pts[t.pts.length - 1];
    return `<path d="${d(t)}" fill="none" stroke="${g}" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round"/>` +
      (t.dotStart ? `<circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="${dot}" fill="${g}"/>` : '') +
      (t.dotEnd ? `<circle cx="${z[0].toFixed(1)}" cy="${z[1].toFixed(1)}" r="${dot}" fill="${g}"/>` : ''); }).join('');
  const moving = pulses ? `<style>.${id}p{fill:none;stroke-width:${stroke * 1.4};stroke-dasharray:${W / 50} ${W * 1.4};animation:${id}run 9s linear infinite}@keyframes ${id}run{from{stroke-dashoffset:${W / 50}}to{stroke-dashoffset:-${W * 1.4}}}@media (prefers-reduced-motion:reduce){.${id}p{display:none}}</style>` +
    tr.filter(t => t.fromLogo).slice(0, pulses).map((t, k) => `<path class="${id}p" d="${d(t)}" stroke="url(#${id}${tr.indexOf(t)})" style="animation-delay:${(-k * 3.1).toFixed(1)}s"/>`).join('') : '';
  const flip = mirror ? ` transform="translate(${W} 0) scale(-1 1)"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"${slice ? ' preserveAspectRatio="xMinYMid slice"' : ''}>` +
    `<defs>${defs}${mask}</defs><g opacity="${opacity}"${flip}><g mask="url(#${id}m)">${body}${moving}</g></g></svg>`;
}

module.exports = { aiTraces, aiLinesSvg, colourAt, fade, HEX, HUES };
