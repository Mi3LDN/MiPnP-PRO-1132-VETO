'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {AutonomousEngine}=require('../core/engine'),{Store}=require('../core/store');
const platform=require('../core/workflow-checks');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'veto-parity-'));
const zoom={installed:true,version:'7.0.0',count:1,update:{status:'current',latestVersion:'7.0.0',currentVersion:'7.0.0'}};
const deps={osSummary:()=>({os:'Example',arch:'x64'}),detectZoom:async()=>zoom,zoomRunning:async()=>false,scan:async()=>({zoom,checks:[{id:'install',name:'Zoom',status:'pass',detail:'Found'}]}),eligibleCachePaths:()=>[],networkPreflight:async()=>({status:'passed',detail:'network'}),mediaPermissions:async()=>({status:'passed',detail:'test needed'}),processes:async()=>({status:'passed',detail:'none'}),interfaceStatus:()=>({status:'passed',detail:'example'}),systemPrivileges:()=>({status:'passed',detail:'example'}),identityCompatibility:()=>({status:'skipped',detail:'not performed'}),localStateInventory:()=>({status:'passed',detail:'none'}),launchCompatibility:()=>({status:'skipped',detail:'not verified'}),originalScopeStatus:()=>({status:'skipped',detail:'website unavailable'})};
test('workflow stages are independently logged as executed, skipped or deferred',async()=>{
 const root=temp();try{const engine=new AutonomousEngine(root,new Store(root),deps);const r=await engine.run();const ids=new Set(r.tasks.map(x=>x.id));
 for(const id of ['privileges','network-adapter','network-identity-check','zoom-location','zoom-helpers','state-inventory','dry-run','meeting-guard','backup-ready','deep-reset','maintenance','dns-remediation','launch-compatibility','zoom-launch','workflow-coverage','support','report'])assert.ok(ids.has(id),`missing ${id}`);
 assert.equal(r.tasks.find(x=>x.id==='network-identity-check').status,'skipped');assert.equal(r.tasks.find(x=>x.id==='deep-reset').status,'skipped');assert.equal(r.changes.length,0);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('advanced reset cannot execute without explicit native authorisation',async()=>{
 const root=temp();try{const s=new Store(root);s.patch({advancedResetEnabled:true});let modified=false;const e=new AutonomousEngine(root,s,{...deps,deepPreview:()=>({count:2,targets:['prefs','logs']}),authorizeDeepReset:async()=>false,backupDeepState:async()=>{modified=true;throw Error('must not execute');}});
 const r=await e.run();assert.equal(modified,false);assert.equal(r.tasks.find(x=>x.id==='deep-reset').status,'deferred');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('adapter metadata never exposes MAC or IP values',()=>{
 const result=platform.interfaceStatus();assert.ok(!/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(result.detail));assert.ok(!/\b[0-9a-f]{2}:[0-9a-f]{2}:/i.test(result.detail));
});
