'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {checkAppUpdate} = require('../core/app-update');

const repo = 'Mi3LDN/MiPnP-PRO-1132-VETO';
const release = (version, prerelease = true, draft = false) => ({
  tag_name: 'v' + version,
  html_url: 'https://github.com/' + repo + '/releases/tag/v' + version,
  prerelease,
  draft
});

test('preview channel detects published evaluation releases, including prereleases', async () => {
  let url;
  const result = await checkAppUpdate({repo, current:'2.8.0', channel:'preview', fetchJson:async next=>{
    url=next;
    return [release('2.8.0'),release('2.9.0'),release('2.10.0',true,true)];
  }});
  assert.match(url,/releases\?per_page=20$/);
  assert.equal(result.status,'available');
  assert.equal(result.latest,'2.9.0');
  assert.equal(result.prerelease,true);
});

test('production channel uses the stable-only endpoint and ignores previews',async()=>{
  let url;
  const result=await checkAppUpdate({repo,current:'2.8.0',channel:'stable',fetchJson:async next=>{
    url=next;
    return release('2.9.0',true);
  }});
  assert.match(url,/releases\/latest$/);
  assert.equal(result.status,'unavailable');
});

test('update links must identify the expected repository and release tag',async()=>{
  const bad=[
    {...release('2.9.0'),html_url:'https://github.com/other/repo/releases/tag/v2.9.0'},
    {...release('2.9.0'),html_url:'https://github.com/' + repo + '/issues/1'},
    {...release('2.9.0'),html_url:'https://example.com/' + repo + '/releases/tag/v2.9.0'},
    {...release('2.9.0'),tag_name:'../v2.9.0'},
    release('2.9.0',true,true)
  ];
  const result=await checkAppUpdate({repo,current:'2.8.0',channel:'preview',fetchJson:async()=>bad});
  assert.equal(result.status,'unavailable');
});

test('preview version order and current-state reporting are numeric',async()=>{
  const result=await checkAppUpdate({repo,current:'2.10.0',channel:'preview',fetchJson:async()=>[release('2.9.9'),release('2.10.0')]});
  assert.equal(result.status,'current');
  assert.equal(result.latest,'2.10.0');
});

test('local desktop-browser server registers its image and bundled font types',()=>{
  const text=fs.readFileSync(path.join(__dirname,'../browser-server.js'),'utf8');
  assert.match(text,/'\.webp':'image\/webp'/);
  assert.match(text,/'\.ttf':'font\/ttf'/);
  const html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
  assert.match(html,/theme-logo-light\.webp/);
  assert.match(html,/theme-logo-dark\.webp/);
  const css=fs.readFileSync(path.join(__dirname,'../renderer/styles.css'),'utf8');
  assert.match(css,/JetBrainsMono-Regular\.ttf/);
});
