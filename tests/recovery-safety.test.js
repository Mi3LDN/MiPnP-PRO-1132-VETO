'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { deepStateCandidates, isAllowlistedStatePath } = require('../core/advanced');
const { steps, summary } = require('../core/workflow-matrix');

test('macOS advanced-reset allowlist includes all five documented data groups and matching log rotations',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'veto23-mac-'));
  try{
    const dir=path.join(home,'Library','Logs'); fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'zoom.us.log'),'safe');
    fs.writeFileSync(path.join(dir,'zoom.us.log.1'),'safe');
    fs.writeFileSync(path.join(dir,'unrelated.log'),'not included');
    const candidates=deepStateCandidates('darwin',home);
    for(const expected of ['Application Support/zoom.us','Caches/us.zoom.xos','Preferences/us.zoom.xos.plist','Saved Application State/us.zoom.xos.savedState','Logs/zoom.us.log','Logs/zoom.us.log.1']){
      assert.ok(candidates.some(p=>p.endsWith(expected)),expected);
    }
    assert.ok(!candidates.some(p=>p.endsWith('unrelated.log')));
    assert.equal(isAllowlistedStatePath(path.join(dir,'zoom.us.log.2'),'darwin',home),true);
    assert.equal(isAllowlistedStatePath(path.join(dir,'other.log'),'darwin',home),false);
    assert.equal(isAllowlistedStatePath(path.join(home,'Documents','file'),'darwin',home),false);
  }finally{fs.rmSync(home,{recursive:true,force:true});}
});

test('platform workflow coverage ledger includes Mac, Windows and browser stages without treating excluded work as executed',()=>{
  assert.ok(steps.some(s=>s.platform==='macOS'&&s.name.includes('Application Support')));
  assert.ok(steps.some(s=>s.platform==='Windows'&&s.name.includes('Secondary Logon')));
  assert.ok(steps.some(s=>s.platform==='Browser'&&s.name.includes('IndexedDB')));
  assert.ok(steps.some(s=>s.policy==='excluded'));
  assert.equal(summary().total,steps.length);
});
test('Chromium companion scopes cleanup to Zoom and only runs on user action',()=>{
  const dir=path.join(__dirname,'../browser-extension/chromium');
  const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions.sort(),['activeTab','cookies','scripting'].sort());
  assert.equal(manifest.host_permissions.every(x=>x.includes('zoom.')),true);
  const script=fs.readFileSync(path.join(dir,'popup.js'),'utf8');
  assert.match(script,/button\.addEventListener\('click'/);
  assert.match(script,/localStorage\.clear\(\)/);
  assert.match(script,/sessionStorage\.clear\(\)/);
  assert.match(script,/indexedDB\.deleteDatabase/);
  assert.match(script,/chrome\.cookies\.remove/);
  assert.match(script,/world:'ISOLATED'/);
  assert.doesNotMatch(script,/chrome\.tabs\.create/);
});
