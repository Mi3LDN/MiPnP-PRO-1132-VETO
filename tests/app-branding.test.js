'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('the supplied light and dark gear artwork is included in the application package',()=>{
  const pkg=JSON.parse(read('package.json'));
  for(const variant of ['dark','light']){
    const file='assets/theme-logo-'+variant+'.webp';
    assert.ok(fs.statSync(path.join(root,file)).size>1000);
    assert.ok(pkg.build.files.includes(file),'packaging must include '+file);
    assert.match(read('renderer/index.html'),new RegExp('theme-logo-'+variant+'\\.webp'));
  }
});

test('official app icon remains stable and theme affects only visible branding',()=>{
  const css=read('renderer/styles.css');
  assert.match(css,/:root\[data-theme="light"\] \.brand-mark-dark\{display:none\}/);
  assert.match(css,/:root\[data-theme="light"\] \.brand-mark-light\{display:block\}/);
  assert.match(css,/@media\(prefers-color-scheme:light\)/);
  assert.match(css,/:root:not\(\[data-theme\]\) \.brand-mark-light\{display:block\}/);
  assert.match(read('renderer/index.html'),/brand-mark-dark/);
  assert.match(read('renderer/index.html'),/brand-mark-light/);
});

test('1132 VETO is the application and MiPnP+ PRO is the brand',()=>{
  const pkg=JSON.parse(read('package.json'));
  assert.equal(pkg.productName,'1132 VETO');
  assert.equal(pkg.build.productName,'1132 VETO');
  assert.match(read('main.js'),/APP_NAME = '1132 VETO by MiPnP\+ PRO'/);
  assert.match(read('renderer/index.html'),/<title>1132 VETO by MiPnP\+ PRO<\/title>/);
  assert.match(read('renderer/index.html'),/by <span class="wm-mi">MiPnP\+<\/span>/);
  assert.match(read('main.js'),/app.setPath\('userData', SETTINGS_HOME\)/);
});
