'use strict';
// Visual regression assertions for the 2.8+ industrial redesign.
// The older spectrum/matte palette is no longer the app specification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('industrial renderer has one source stylesheet and adaptive light/dark palettes', () => {
  const css=read('renderer/styles.css');
  const html=read('renderer/index.html');
  assert.match(css, /--bg:#16181D/);
  assert.match(css, /--surface:#20232A/);
  assert.match(css, /--bg:#E3E6EA/);
  assert.match(css, /--surface:#EFF1F4/);
  assert.match(css, /--accent:#FDBF0F/);
  assert.match(css, /prefers-color-scheme:light/);
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.doesNotMatch(css, /#00E5FF|#A26BFF|#FF5FCB|#9DF2CB|ai-lines\.svg|code-1132\.svg/);
  assert.match(html, /id="pref-theme"/);
  for(const mode of ['system','light','dark']) assert.match(html,new RegExp('value="'+mode+'"'));
});

test('no added CSS layer: renderer still loads its original single stylesheet with bundled WOFF2 fonts', () => {
  const html=read('renderer/index.html');
  assert.equal((html.match(/<link[^>]+rel="stylesheet"/g)||[]).length,1);
  assert.match(html,/href="\.\/styles\.css"/);
  const css=read('renderer/styles.css');
  assert.match(css,/font-family:var\(--font\)/);
  assert.match(css,/BarlowCondensed-Regular\.woff2/);
  assert.match(css,/ShareTechMono-Regular\.woff2/);
  assert.doesNotMatch(css,/MiPnP Display|Montserrat|JetBrains Mono|--mono/);
});

test('approved logo and app icon variants remain intact', () => {
  const png=fs.readFileSync(path.join(root,'assets','app-icon.png'));
  assert.equal(png[25],6,'RGBA');
  assert.ok(fs.existsSync(path.join(root,'assets','brand-source','MiPnP-PRO-icon-2026.png')));
  for(const f of ['browser-extension/chromium/icon-16.png','browser-extension/chromium/icon-48.png','browser-extension/chromium/icon-128.png','website/assets/favicon-64.png']) assert.ok(fs.statSync(path.join(root,f)).size > 200,f);
});

test('reports continue to generate independently of the renderer palette', () => {
  const r={run_id:'a',started_at:'2026-12-19T00:00:00Z',finished_at:'2026-12-19T00:01:00Z',outcome:'Ready',readiness_score:100,checks:[],tasks:[],system:{},zoom:{}};
  const {pdfSummary}=require('../core/summary-pdf');
  const {summaryHtml}=require('../core/summary-html');
  const {translator}=require('../core/i18n');
  assert.ok(pdfSummary(r).length>1000);
  assert.match(summaryHtml(r,translator(null)),/class="abs lines"><svg/);
});
