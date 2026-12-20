'use strict';
// The MiPnP+ PRO 1132 VETO logo for terminals: the current logo as 24-bit ANSI block art, beside the wordmark set in
// the "ANSI Shadow" figlet font in crisp industrial white and logo amber (#FDBF0F) with grey shadow strokes.
// Used by the command-line run (cli.js) and the ANSI report export (report.js).
const DATA = require('./ansi-logo-data');

const YELLOW = [0xFD, 0xBF, 0x0F], SHADOW = [0x6A, 0x70, 0x7A], TEXT = [0xEC, 0xEE, 0xF2];
const STOPS = [TEXT, TEXT, YELLOW, YELLOW];
const ESC = '\x1b[', RESET = '\x1b[0m';
const fg = c => `${ESC}38;2;${c[0]};${c[1]};${c[2]}m`;
const bg = c => `${ESC}48;2;${c[0]};${c[1]};${c[2]}m`;
const hex = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
function spectrum(f) {
  const x = Math.max(0, Math.min(1, f));
  return x >= 0.65 ? YELLOW : TEXT;
}

/** The logo as rows of ANSI text: half-block cells, upper pixel as the foreground, lower pixel as the background. */
function logoRows() {
  return DATA.logo.map(row => row.map(([t, b]) => {
    if (!t && !b) return RESET + ' ';
    if (t && b) return fg(hex(t)) + bg(hex(b)) + '▀';
    return RESET + fg(hex(t || b)) + (t ? '▀' : '▄');
  }).join('') + RESET);
}

/** Wordmark lines in ANSI Shadow: solid blocks coloured in industrial white/yellow, box-drawing shadow in grey. */
function shadowRows(lines, solid) {
  const w = lines[0].length;
  return lines.map(l => [...l].map((ch, x) => ch === ' ' ? ' ' : ch === '█' ? fg(solid || spectrum(x / (w - 1))) + ch : fg(SHADOW) + ch).join('') + RESET);
}

/** The full banner. Falls back to a narrower layout when the terminal is not wide enough, and to plain text without colour. */
function ansiBanner({ colour = true, columns = Infinity, version = '' } = {}) {
  const tag = `ZOOM HEALTH CHECK${version ? '  ·  v' + version : ''}`;
  if (!colour) return [...DATA.brand, ...DATA.veto, '', tag].map(l => l.trimEnd()).join('\n');
  const brand = shadowRows(DATA.brand), veto = shadowRows(DATA.veto, YELLOW);
  const words = [...brand, '', ...veto, '', fg(YELLOW) + tag + RESET];
  const logoW = DATA.logo[0].length, wordW = DATA.brand[0].length;
  if (columns >= logoW + 2 + wordW) {
    const logo = logoRows(), top = Math.max(0, Math.floor((logo.length - words.length) / 2));
    return logo.map((l, i) => l + '  ' + (words[i - top] || '')).join('\n') + RESET;
  }
  if (columns >= wordW) return words.join('\n') + RESET;
  return `${fg(TEXT)}MiPnP+ ${fg(YELLOW)}PRO 1132 VETO${RESET}\n${fg(YELLOW)}${tag}${RESET}`;
}

module.exports = { ansiBanner, spectrum, STOPS };
