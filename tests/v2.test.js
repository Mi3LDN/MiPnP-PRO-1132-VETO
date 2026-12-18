'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { ReportStore, simplePdf, sanitized, redact } = require('../core/report');
const { deepStateCandidates, safeSource } = require('../core/advanced');
const { inspectNetwork } = require('../core/environment');
const { check, score } = require('../core/diagnostics');
const { installerEndpoint, assertOfficialUrl, compareVersions } = require('../core/zoom-update');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veto-v2-'));
const fakeChecks = [check('install','Zoom','pass','found'), check('zoom-update','Zoom update','pass','current'),check('dns','DNS','pass','resolved'),check('secure','TLS','pass','connected')];
const fakeZoom = { installed: true, version: '7.0.0', running: false, update: {status:'current',currentVersion:'7.0.0',latestVersion:'7.0.0'} };
const fakeDeps = (more = {}) => ({
  osSummary: () => ({ os:'Test OS',arch:'x64'}),
  detectZoom: async() => fakeZoom, zoomRunning: async() => false,
  scan: async cb => { for(const c of fakeChecks) cb(c); return {checks:fakeChecks, zoom:fakeZoom}; },
  eligibleCachePaths: () => [], networkPreflight: async()=>({status:'passed', detail:'Fake lab network available.'}),
  mediaPermissions: async()=>({status:'passed',detail:'No media permission activated.'}),
  ...more
});
test('v2 runs completely without editing data and creates PDF, TXT, JSON and audit JSONL', async() => {
  const root = tmp(); try {
    const store = new Store(root); store.patch({ startZoomAfterCare: false }); // read-only run, like the CLI
    const engine = new AutonomousEngine(root,store,fakeDeps());
    const events = []; engine.on('event', e => events.push(e));
    const result = await engine.run();
    assert.equal(result.outcome, 'Ready'); assert.equal(result.readiness_score,100);
    assert.ok(events.length >= 20); assert.equal(result.changes.length,0);
    const folder = engine.reports.folder(result.run_id);
    for(const f of ['report.json','summary.txt','summary.pdf','audit.jsonl']) assert.ok(fs.statSync(path.join(folder,f)).size > 60);
    assert.equal(fs.readFileSync(path.join(folder,'summary.pdf')).subarray(0,8).toString(), '%PDF-1.4');
    assert.equal(engine.reports.list()[0].id,result.run_id);
    const exported=engine.reports.get(result.run_id);assert.equal(exported.outcome,'Ready');
    const audits=fs.readFileSync(path.join(folder,'audit.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(audits[0].prev_hash, 'GENESIS');
    for (let i=0;i<audits.length;i++) {
      if (i) assert.equal(audits[i].prev_hash,audits[i-1].hash);
      const { hash, ...payload } = audits[i];
      assert.equal(hash,crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
    }
    assert.equal(audits[audits.length-1].hash,result.audit_hash);
    assert.ok(audits.every(x => x.run_id === result.run_id));
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('running Zoom blocks autonomous cache changes even when user opted in',async()=>{
  const root=tmp(); try {
    const store=new Store(root);store.patch({automaticSafeMaintenance:true,maintenanceConsent:true}); let count=0;
    const engine=new AutonomousEngine(root,store,fakeDeps({zoomRunning:async()=>true,eligibleCachePaths:()=>['/fake/cache'],backupCache:async()=>{count++;throw Error('should not run');}}));
    const result=await engine.run(); assert.equal(count,0); assert.equal(result.changes.length,0);
    assert.ok(result.tasks.some(x=>x.id==='maintenance'&&x.status==='deferred'));
  } finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('autonomous cache repair creates a real recovery record when consent granted',async()=>{
  const root=tmp();try {
    const store=new Store(root);store.patch({automaticSafeMaintenance:true,maintenanceConsent:true});
    const engine=new AutonomousEngine(root,store,fakeDeps({eligibleCachePaths:()=>['/fake/cache'],backupCache:async()=>({id:crypto.randomUUID(),at:new Date().toISOString(),label:'temporary cache',moved:[{from:'/fake/cache',to:'/fake/backup'}]})}));
    const result=await engine.run();assert.equal(result.changes.length,1); assert.equal(store.get().backups.length,1);
    assert.equal(result.tasks.find(x=>x.id==='maintenance').status,'passed');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('failed diagnostic task still produces a complete failure report',async()=>{
  const root=tmp();try {
    const store=new Store(root);
    const engine=new AutonomousEngine(root,store,fakeDeps({scan:async()=>{throw Error('test failure');}}));
    const result=await engine.run();assert.equal(result.outcome,'Incomplete');
    assert.match(fs.readFileSync(path.join(engine.reports.folder(result.run_id),'summary.txt'),'utf8'),/Incomplete/);
    assert.ok(result.tasks.some(x=>x.status==='failed'));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('concurrent runs are rejected and cancellation leaves a report',async()=>{
 const root=tmp();try{
  const store=new Store(root);let unblock; const pending=new Promise(r=>unblock=r);
  const engine=new AutonomousEngine(root,store,fakeDeps({scan:async()=>{await pending; return {checks:fakeChecks, zoom:fakeZoom};}}));
  const first=engine.run(); await new Promise(r=>setTimeout(r,35));
  await assert.rejects(()=>engine.run(),/already running/);
  assert.equal(engine.cancel(),true);unblock();
  const result=await first;assert.equal(result.outcome,'Cancelled');assert.ok(fs.existsSync(path.join(engine.reports.folder(result.run_id),'summary.pdf')));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('reports mask private identifiers and omit sensitive keys',()=>{
 const user = os.homedir();
 assert.ok(!redact(`${user}/Zoom something@example.com 10.10.10.2`).includes('something@example.com'));
 assert.deepEqual(sanitized({password:'abc',message:'hello',child:{accessToken:'abc',email:'a@b.com'}}),{message:'hello',child:{email:'[EMAIL REDACTED]'}});
 assert.throws(()=>new ReportStore(tmp()).folder('../../evil'),/Invalid report ID/);
 assert.throws(()=>new ReportStore(tmp()).exportFile(crypto.randomUUID(),'exe'),/Unsupported/);
});
test('dependency-free PDF is structurally parseable in multiple pages',()=>{
 const p = simplePdf(Array(160).fill('Long results from Zoom checks and verified maintenance operations'));
 assert.ok(p.toString('latin1').includes('/Count 4'));
 assert.ok(p.toString('latin1').includes('xref'));
 assert.ok(p.toString('latin1').includes('%%EOF'));
});
test('advanced reset target lists are strictly allowlisted and reject symlink targets',()=>{
 const mac = deepStateCandidates('darwin','/Users/Example'); assert.ok(mac.every(x => x.startsWith('/Users/Example/Library/')));
 assert.ok(!mac.some(x => /record|credential|cookie|token/i.test(x)));
 const win=deepStateCandidates('win32','C:/Users/Example',{APPDATA:'C:/Roaming',LOCALAPPDATA:'C:/Local'});
 assert.ok(win.some(x => x.endsWith('Zoom.ini')));
 const root=tmp();try{const f=path.join(root,'target');fs.writeFileSync(f,'x');assert.equal(safeSource(f,[f]),true);const symlink=path.join(root,'link');fs.symlinkSync(f,symlink);assert.equal(safeSource(symlink,[symlink]),false);assert.equal(safeSource(f,['/different/path']),false);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('update resolution and URL policy do not accept third-party domains',()=>{
 assert.match(installerEndpoint('darwin','arm64'),/archType=arm64/);
 assert.throws(()=>assertOfficialUrl('http://zoom.us/client/latest/Zoom.pkg'),/untrusted/);
 assert.throws(()=>assertOfficialUrl('https://zoom.us.evil.io/thing'),/untrusted/);
 assert.equal(compareVersions('7.2.0.2','7.3.0.1'),-1);
});
test('settings enforce boolean safety and do not allow unknown fields',()=>{
 const root=tmp();try {const store=new Store(root);store.patch({maintenanceConsent:false});store.patch({automaticSafeMaintenance:true,maintenanceConsent:'yes',logRetentionDays:300,other:'SECRET'});const result=store.get();assert.equal(result.maintenanceConsent,false);assert.equal(result.automaticSafeMaintenance,true);assert.equal(result.logRetentionDays,300);assert.equal(result.other,undefined);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('single-page native UI has one primary repair action, built-in console, summary and in-app prompts',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
 for(const id of ['run-button','console-rows','progress-fill','consent-dialog','report-outcome','open-pdf','settings-drawer','camera-preview'])assert.ok(html.includes(`id="${id}"`));
 assert.match(html,/Start Complete Recovery/);assert.match(html,/Built-in process console/);assert.match(html,/Live preflight/);
 assert.doesNotMatch(html,/data-view=/);
 const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');assert.match(main,/contextIsolation: true/);assert.match(main,/sandbox: true/);
});
test('network preflight never exports MAC address or actual IP',()=>{
 const result=inspectNetwork();assert.ok(Number.isInteger(result.adapterCount));assert.equal('address' in result,false);assert.equal('mac' in result,false);
});

test('verified Zoom installer staging is logged and never misreported as installed',async()=>{
  const root=tmp();try {
    const store=new Store(root);store.patch({automaticZoomUpdates:true});let staged=0;
    const zoom={...fakeZoom,update:{status:'update-available',currentVersion:'7.0.0',latestVersion:'7.1.0'}};
    const engine=new AutonomousEngine(root,store,fakeDeps({detectZoom:async()=>zoom,scan:async()=>({checks:fakeChecks,zoom}),prepareZoomUpdate:async()=>{staged++;return {status:'deferred',version:'7.1.0'};}}));
    const result=await engine.run();assert.equal(staged,1);assert.equal(result.outcome,'Deferred');
    assert.equal(result.changes.length,0);
    assert.ok(result.tasks.some(t=>t.id==='update'&&t.status==='deferred'));
    assert.match(fs.readFileSync(path.join(engine.reports.folder(result.run_id),'summary.txt'),'utf8'),/Awaiting Zoom to close/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('locked-down builder configuration has the gold assets and valid signed-package targets',()=>{
  const pkg=require('../package.json');
  assert.equal(pkg.version,'2.7.2');assert.equal(pkg.devDependencies.electron,'45.8.0');
  assert.ok(pkg.build.files.includes('core/**/*'));
  assert.ok(!Object.hasOwn(pkg.build.mac, 'identity'), 'Signing is controlled by build credentials rather than hard-disabled');
  for(const file of ['app-icon.png','app-icon.ico','app-icon.icns']) assert.ok(fs.statSync(path.join(__dirname,'../assets',file)).size>100);
});
