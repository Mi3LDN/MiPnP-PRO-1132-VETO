'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('v2.8 theme: flat matte grey on charcoal with cyan, purple, pink and pastel green; gradient selection borders; green buttons', () => {
  for (const f of ['renderer/styles.css', 'website/styles.css']) {
    const css = read(f);
    for (const v of ['--bg:#1F2126', '--surface:#2C2F35', '--cyan:#00E5FF', '--purple:#A26BFF', '--pink:#FF5FCB', '--green:#9DF2CB', '--spectrum:linear-gradient(', '--spectrum-ring:linear-gradient(']) assert.ok(css.includes(v), `${f} ${v}`);
    assert.doesNotMatch(css, /#0B0D10|#161A20|#F59E0B|--amber/i, `${f}: previous obsidian/slate/amber theme fully removed`);
    assert.doesNotMatch(css, /box-shadow|--sheen|--edge|--well/, `${f}: flat, no shadows or metallic sheen`);
    assert.match(css, /\.primary\{background:var\(--green\);color:var\(--on-accent\)/, `${f}: main buttons are flat pastel green`);
    assert.doesNotMatch(css, /var\(--pink\)\);color:#fff|--accent-grad/, `${f}: no pink buttons`);
    assert.match(css, /body\{[^}]*code-1132\.svg/, `${f}: 1132 code pattern behind the page`);
  }
  for (const f of ['assets/code-1132.svg', 'website/assets/code-1132.svg']) assert.match(read(f), /^<svg[^>]*viewBox[\s\S]*>1132</, f);
  const pkg = JSON.parse(read('package.json'));
  for (const f of ['assets/ai-lines.svg', 'assets/code-1132.svg']) assert.ok(pkg.build.files.includes(f), `packaged: ${f}`);
});

test('v2.8 theme: AI lines run from the logo across every header that carries it', () => {
  assert.match(read('renderer/styles.css'), /\.header::before\{[^}]*ai-lines\.svg/);
  const web = read('website/styles.css');
  assert.match(web, /header::before\{[^}]*ai-lines\.svg/); assert.match(web, /\.visual::before\{[^}]*ai-lines-hero\.svg/);
  for (const f of ['assets/ai-lines.svg', 'website/assets/ai-lines.svg', 'website/assets/ai-lines-hero.svg']) assert.match(read(f), /^<svg[^>]*viewBox/, f);
  // Both report renderers draw the same deterministic traces from core/ai-lines.js.
  const { aiTraces } = require('../core/ai-lines');
  assert.deepEqual(aiTraces(672, 112), aiTraces(672, 112));
  const tr = aiTraces(672, 112);
  for (const t of tr.filter(x => x.fromLogo)) assert.equal(t.pts[0][0], 0, 'logo traces start at the logo edge');
  assert.ok(tr.some(x => !x.fromLogo && x.dotStart && x.dotEnd), 'loose segments with a dot at each end');
  assert.deepEqual(new Set(tr.map(x => x.hue)), new Set([0, 1, 2, 3]), 'traces start from each of the four accents');
  const svg = read('assets/ai-lines.svg');
  for (const h of ['#00E5FF', '#A26BFF', '#FF5FCB', '#9DF2CB']) assert.ok((svg.match(new RegExp(`stop-color="${h}"`, 'g')) || []).length >= 13, `every trace gradient includes ${h}`);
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

test('v2.8 selection borders are the four-colour gradient', () => {
  assert.match(read('renderer/styles.css'), /\.lang-tile\.sel\{[^}]*var\(--spectrum-ring\) border-box/);
  assert.match(read('website/styles.css'), /\.download-grid article\.recommended\{[^}]*var\(--spectrum-ring\) border-box/);
});

test('v2.8 reports use the app theme: charcoal page, grey panels, pastel status colours', () => {
  const r = { run_id: 'a', started_at: '2026-12-19T00:00:00Z', finished_at: '2026-12-19T00:01:00Z', outcome: 'Ready', readiness_score: 100, checks: [], tasks: [], system: {}, zoom: {} };
  const html = require('../core/summary-html').summaryHtml(r, require('../core/i18n').translator(null));
  assert.match(html, /body\{[^}]*background:#1F2126/); assert.match(html, /\.card\{[^}]*background:#2C2F35/);
  assert.doesNotMatch(html, /background:#fff[;}]/, 'no white panels');
});
