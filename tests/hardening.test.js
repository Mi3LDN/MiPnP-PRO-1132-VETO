'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {zoomRunning,check}=require('../core/diagnostics');
const {Store}=require('../core/store');
const {AutonomousEngine}=require('../core/engine');
const {ReportStore}=require('../core/report');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'veto-qa-'));
test('failed process query never authorises destructive Zoom operations',async()=>{
 assert.equal(await zoomRunning('darwin',async()=>({ok:false,output:''})),true);
 assert.equal(await zoomRunning('win32',async()=>({ok:false,output:''})),true);
 assert.equal(await zoomRunning('darwin',async()=>({ok:true,output:''})),false);
 assert.equal(await zoomRunning('darwin',async()=>({ok:true,output:'1234'})),true);
});
test('older recovery snapshots remain visible and restorable in the registry',()=>{
 const root=tmp();try{
  const s=new Store(root);for(let i=0;i<26;i++)s.addBackup({id:crypto.randomUUID(),label:`Recovery ${i}`,at:new Date().toISOString(),moved:[]});
  assert.equal(new Store(root).get().backups.length,26);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('audit verification detects tampered task entries',async()=>{
 const root=tmp();try{
  const store=new Store(root);
  const zoom={installed:true,version:'7.0.0',update:{status:'current',currentVersion:'7.0.0',latestVersion:'7.0.0'}};
  const checks=[check('install','Zoom','pass','yes'),check('dns','DNS','pass','yes')];
  const e=new AutonomousEngine(root,store,{osSummary:()=>({os:'Test',arch:'x64'}),detectZoom:async()=>zoom,zoomRunning:async()=>false,scan:async()=>({zoom,checks}),eligibleCachePaths:()=>[],networkPreflight:async()=>({status:'passed',detail:'ok'}),mediaPermissions:async()=>({status:'passed',detail:'ok'})});
  const result=await e.run(); assert.equal(e.reports.verifyAudit(result.run_id).valid,true);
  const file=path.join(e.reports.folder(result.run_id),'audit.jsonl');
  fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('Starting task','Changed task'));
  assert.equal(e.reports.verifyAudit(result.run_id).valid,false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('actual DNS repair triggers a second scan and comparison in the final report',async()=>{
 const root=tmp();try{
  const store=new Store(root);store.patch({maintenanceConsent:true,automaticSafeMaintenance:true,startZoomAfterCare:false});
  let scans=0,dnsFixes=0;
  const zoom={installed:true,version:'7.0.0',update:{status:'current',currentVersion:'7.0.0',latestVersion:'7.0.0'}};
  const deps={osSummary:()=>({os:'Test',arch:'x64'}),detectZoom:async()=>zoom,zoomRunning:async()=>false,scan:async()=>{scans++;return{zoom,checks:[check('dns','DNS',scans>1?'pass':'fail','test')]};},eligibleCachePaths:()=>[],networkPreflight:async()=>({status:'passed',detail:'ok'}),mediaPermissions:async()=>({status:'passed',detail:'ok'}),flushDns:async()=>{dnsFixes++;return {results:[{command:'test',ok:true}]};}};
  const e=new AutonomousEngine(root,store,deps);const result=await e.run();
  assert.equal(scans,2);assert.equal(dnsFixes,1);assert.equal(result.post_checks.length,1);
  assert.equal(result.post_readiness_score,100);assert.ok(result.baseline_readiness_score<100);assert.equal(result.outcome,'Ready');
  assert.match(fs.readFileSync(path.join(e.reports.folder(result.run_id),'summary.txt'),'utf8'),/Post-repair readiness: 100/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('local launch mode bundles only built-in Node dependencies and metallic assets',()=>{
 const root=path.join(__dirname,'..');const server=fs.readFileSync(path.join(root,'browser-server.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'renderer/index.html'),'utf8');
 assert.match(server,/listen\(0,\s*'127\.0\.0\.1'/);assert.match(server,/crypto\.randomBytes\(32\)/);assert.match(server,/Non-local host rejected/);
 assert.match(html,/bridge-browser\.js/);assert.match(html,/connect-src 'self'/);
 assert.ok(fs.statSync(path.join(root,'assets','app-icon.png')).size>100_000);for(const s of [16,32,48,64,128,256,512])assert.ok(fs.existsSync(path.join(root,'assets','icons',`${s}x${s}.png`)));
 assert.ok(fs.existsSync(path.join(root,'assets','logo.webp')));
 assert.ok(!fs.existsSync(path.join(root,'assets','identity-horizontal.png')));
 assert.doesNotMatch(fs.readFileSync(path.join(root,'renderer/styles.css'),'utf8'),/font-family:\s*ESP/i);
});
