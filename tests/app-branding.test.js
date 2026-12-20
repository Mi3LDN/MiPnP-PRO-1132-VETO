'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('the single unified emblem artwork is included in the application package',()=>{
  const pkg=JSON.parse(read('package.json'));
  const file='assets/logo.webp';
  assert.ok(fs.statSync(path.join(root,file)).size>1000);
  assert.ok(pkg.build.files.includes(file),'packaging must include '+file);
  assert.match(read('renderer/index.html'),/assets\/logo\.webp/);
  assert.equal(fs.existsSync(path.join(root,'assets/theme-logo-dark.webp')),false,'old dark theme logo removed');
  assert.equal(fs.existsSync(path.join(root,'assets/theme-logo-light.webp')),false,'old light theme logo removed');
});

test('unified emblem renders consistently in both light and dark modes without header AI lines',()=>{
  const css=read('renderer/styles.css');
  const html=read('renderer/index.html');
  assert.match(css,/\.brand-mark\{width:56px;height:56px;object-fit:contain\}/);
  assert.doesNotMatch(css,/brand-mark-dark|brand-mark-light|ai-lines\.svg/);
  assert.doesNotMatch(html,/theme-logo-dark|theme-logo-light/);
});

test('MiPnP+ PRO 1132 VETO branding uses squared equal-width header lockup with transparent PRO box and logo-coloured 1132',()=>{
  const pkg=JSON.parse(read('package.json'));
  const html=read('renderer/index.html');
  assert.equal(pkg.productName,'1132 VETO');
  assert.equal(pkg.build.productName,'1132 VETO');
  assert.match(read('main.js'),/APP_NAME = 'MiPnP\+ PRO 1132 VETO'/);
  assert.match(html,/<title>MiPnP\+ PRO 1132 VETO — Zoom Health Check<\/title>/);
  assert.match(html,/<span class="brand-byline"><span class="wm-mi">MiPnP\+<\/span><svg class="wm-pro-badge"[^>]*><defs><mask id="pro-cutout">[\s\S]*?>PRO<\/text><\/mask><\/defs><rect[^>]*fill="#FFFFFF" mask="url\(#pro-cutout\)"\/><\/svg><\/span>/);
  assert.match(html,/<span class="wm-line"><span class="wm-1132">1132<\/span><span class="wm-veto">VETO<\/span><\/span>/);
  assert.match(html,/<span class="brand-tag"><span>ZOOM<\/span><span>HEALTH<\/span><span>CHECK<\/span><\/span>/);
  assert.match(html,/<span class="foot-brand" translate="no">MiPnP\+ PRO 1132 VETO<\/span>/);
  assert.match(read('main.js'),/app.setPath\('userData', SETTINGS_HOME\)/);
});
