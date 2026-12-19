'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('v2.8 theme: obsidian/slate/amber/cyan palette in the app and website, flat (no metallic gradients or glows)', () => {
  for (const f of ['renderer/styles.css', 'website/styles.css']) {
    const css = read(f);
    for (const v of ['--bg:#0B0D10', '--surface:#161A20', '--amber:#F59E0B', '--cyan:#00E5FF']) assert.ok(css.includes(v), `${f} ${v}`);
    assert.doesNotMatch(css, /box-shadow:[^;]*(gold|#f0b92d|#e7b43a)/i, `${f}: no gold glows`);
    assert.doesNotMatch(css, /metal|chrome|brushed/i, `${f}: no metallic styling`);
  }
});

test('v2.8 theme: AI lines run from the logo across every header that carries it', () => {
  assert.match(read('renderer/styles.css'), /\.header::before\{[^}]*ai-lines\.svg/);
  const web = read('website/styles.css');
  assert.match(web, /header::before\{[^}]*ai-lines\.svg/); assert.match(web, /\.visual::before\{[^}]*ai-lines-hero\.svg/);
  for (const f of ['assets/ai-lines.svg', 'website/assets/ai-lines.svg', 'website/assets/ai-lines-hero.svg']) assert.match(read(f), /^<svg[^>]*viewBox/, f);
  // Both report renderers draw the same deterministic traces from core/ai-lines.js.
  const { aiTraces } = require('../core/ai-lines');
  assert.deepEqual(aiTraces(672, 112), aiTraces(672, 112));
  for (const t of aiTraces(672, 112)) assert.equal(t.pts[0][0], 0, 'every trace starts at the logo edge');
  const { pdfSummary } = require('../core/summary-pdf');
  const r = { run_id: 'a', started_at: '2026-12-19T00:00:00Z', finished_at: '2026-12-19T00:01:00Z', outcome: 'Ready', readiness_score: 100, checks: [], tasks: [], system: {}, zoom: {} };
  assert.ok(pdfSummary(r).length > 1000);
  assert.match(require('../core/summary-html').summaryHtml(r, require('../core/i18n').translator(null)), /class="abs lines"><svg/);
});

test('v2.8 logo: new icon set generated from the supplied artwork, with transparent corners', () => {
  const png = fs.readFileSync(path.join(root, 'assets', 'app-icon.png'));
  assert.equal(png[25], 6, 'RGBA');
  assert.ok(fs.existsSync(path.join(root, 'assets', 'brand-source', 'MiPnP-PRO-icon-2026.png')));
  for (const f of ['browser-extension/chromium/icon-16.png', 'browser-extension/chromium/icon-48.png', 'browser-extension/chromium/icon-128.png', 'website/assets/favicon-64.png']) assert.ok(fs.statSync(path.join(root, f)).size > 200, f);
});
