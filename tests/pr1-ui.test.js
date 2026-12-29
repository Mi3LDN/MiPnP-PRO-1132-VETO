'use strict';
// PR #1 review: UI, launcher, extension, packaging, CI and website fixes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('the start button cannot open two start prompts at once', () => {
  const src = read('renderer/app.js');
  const start = src.slice(src.indexOf('async function start()'), src.indexOf('function defaultChoices'));
  assert.match(start, /if\s*\(\s*!api\s*\|\|\s*busy\s*\|\|\s*starting\s*\)\s*return;/);
  assert.match(start, /starting\s*=\s*true;/);
  assert.match(start, /finally\s*\{\s*starting\s*=\s*false;\s*\}/);
});

test('browser mode allows the ANSI log export the UI offers', () => {
  assert.match(read('renderer/bridge-browser.js'), /\['pdf',\s*'json',\s*'txt',\s*'ansi'\]\.includes\(format\)/);
});

test('the Windows source launcher CALLs npm so it returns to the script', () => {
  const lines = read('scripts/launch-windows.cmd').split(/\r?\n/).map(l => l.trim());
  for (const l of lines) if (/^npm\b/i.test(l)) assert.fail(`npm without CALL: ${l}`);
  assert.ok(lines.includes('call npm --version >nul 2>nul'));
});

test('the extension removes cookies through https URLs only, matching its host permissions', () => {
  const src = read('browser-extension/chromium/popup.js');
  assert.doesNotMatch(src, /'http'/);
  assert.match(src, /url:`https:\/\/\$\{host\}/);
});

test('the Windows installer and portable app have different file names', () => {
  const b = JSON.parse(read('package.json')).build;
  assert.ok(b.nsis.artifactName && b.portable && b.portable.artifactName, 'both targets name their own file');
  assert.notEqual(b.nsis.artifactName, b.portable.artifactName);
  assert.notEqual(b.nsis.artifactName, b.artifactName);
});

test('pull-request builds never receive signing secrets', () => {
  const yml = read('.github/workflows/build.yml');
  const jobs = yml.split(/\n  (?=[a-z-]+:\n)/);
  const prJob = jobs.find(j => /^pr-build:/.test(j));
  assert.ok(prJob, 'a separate pull-request build job');
  assert.doesNotMatch(prJob, /secrets\./);
  const signed = jobs.find(j => /^build:/.test(j));
  assert.match(signed, /environment: release/);
  assert.match(signed, /if: startsWith\(github\.ref, 'refs\/tags\/v'\) \|\| github\.event_name == 'workflow_dispatch'/);
  assert.doesNotMatch(signed, /pull_request/);
});

test('website downloads point at files that are actually published', () => {
  const html = read('website/index.html');
  const v = require('../package.json').version;
  assert.doesNotMatch(html, /href="\.\/downloads\//);
  assert.ok(html.includes(`href="https://github.com/Mi3LDN/MiPnP-PRO-1132-VETO/releases/download/v${v}/1132-VETO-Chromium-Extension.zip"`));
  assert.ok(html.includes(`releases/download/v${v}/SHA256SUMS.txt`));
  // the release workflow must still publish those exact names
  const yml = read('.github/workflows/build.yml');
  assert.match(yml, /dist\/1132-VETO-Chromium-Extension\.zip/); assert.match(yml, /SHA256SUMS\.txt/);
});

test('the local-server test uses its own data folder', () => {
  assert.match(read('core/paths.js'), /VETO_DATA_DIR/);
  assert.match(read('browser-server.js'), /resolveStateRoot/);
  assert.match(read('tests/local-api.test.js'), /VETO_DATA_DIR/);
});
