'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'renderer/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'renderer/app.js'), 'utf8');
const store = fs.readFileSync(path.join(root, 'core/store.js'), 'utf8');

test('industrial stylesheet replaces the old rainbow source, removes JetBrains Mono, and uses logo colour #FDBF0F', () => {
  for (const old of ['#00E5FF','#A26BFF','#FF5FCB','#9DF2CB','ai-lines.svg','code-1132.svg','MiPnP Display','Montserrat','JetBrains Mono','--mono','--spectrum','--cyan','--purple','--pink']) {
    assert.equal(css.includes(old), false, 'Old style must be removed: '+old);
  }
  assert.match(css, /--accent:\s*#FDBF0F/);
  assert.match(css, /--font:\s*"Barlow Condensed"[^;]*sans-serif/);
  assert.match(css, /--display:\s*"Share Tech Mono"/);
});

test('three appearance modes exist, with OS-driven auto mode', () => {
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*light\)/);
  assert.match(css, /:root:not\(\[data-theme\]\)/);
  assert.match(html, /id="pref-theme"/);
  for(const mode of ['system','light','dark']) assert.match(html,new RegExp('value="'+mode+'"'));
  assert.match(app,/removeAttribute\('data-theme'\)/);
  assert.match(app,/setAttribute\('data-theme',\s*\w+\)/);
  assert.match(app,/api\.saveSettings\(\{\s*theme:\s*requested\s*\}\)/);
});

test('appearance persists and defaults to the OS', () => {
  assert.match(store,/theme:\s*'system'/);
  assert.match(store,/includes\(settings\.theme\)/);
  assert.match(app,/applyTheme\(prefs\.theme\s*\|\|\s*'system'\)/);
});

test('recovery UI and 14-language selector remain intact', () => {
  for(const id of ['run-button','preflight-checks','console-rows','report-outcome','pref-language','lang-dialog','run-dialog','advanced-details']) {
    assert.ok(html.includes('id="'+id+'"'), 'Missing '+id);
  }
});
