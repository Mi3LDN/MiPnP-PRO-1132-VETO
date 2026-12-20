'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {once}=require('node:events');
const fs=require('node:fs');
const os=require('node:os');
const runner=path.resolve(__dirname,'../browser-server.js');
test('local browser app serves real diagnostics, secured APIs and PDF reports', {timeout:35000},async()=>{
 // Its own data folder: the test must never write reports into, or prune, the developer's real ones.
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'veto-local-api-'));
 const proc=spawn(process.execPath,[runner],{env:{...process.env,VETO_NO_BROWSER:'1',VETO_DATA_DIR:dataDir},stdio:['ignore','pipe','pipe']});
 try {
  let buffer=''; const url=await Promise.race([
    new Promise((resolve,reject)=>{
      proc.stdout.on('data',chunk=>{buffer+=chunk.toString();const m=buffer.match(/LOCAL_URL=(http:\/\/127\.0\.0\.1:\d+\/renderer\/index\.html\?t=[a-f0-9]+)/);if(m)resolve(m[1]);});
      proc.on('exit',code=>reject(new Error(`Local server quit with ${code}: ${buffer}`)));
    }),
    new Promise((_,reject)=>setTimeout(()=>reject(Error('Local server did not start')),6000))
  ]);
  const base=url.replace(/renderer\/index\.html\?.*/, ''); const secret=new URL(url).searchParams.get('t');
  const html=await fetch(url).then(r=>r.text()); assert.match(html,/Built-in process console/);assert.match(html,/bridge-browser\.js/);
  // The fallback browser UI must serve the official theme artwork, not a broken image.
  for(const name of ['theme-logo-light.webp','theme-logo-dark.webp']){
    const image=await fetch(base+'assets/'+name);
    assert.equal(image.status,200,name);
    assert.match(image.headers.get('content-type')||'',/^image\/webp/,name);
    const data=Buffer.from(await image.arrayBuffer());
    assert.equal(data.toString('ascii',0,4),'RIFF',name);
    assert.equal(data.toString('ascii',8,12),'WEBP',name);
  }
  const denied=await fetch(base+'api/bootstrap',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  assert.equal(denied.status,403);
  const deniedOrigin=await fetch(base+'api/bootstrap?t='+secret,{method:'POST',headers:{'Origin':'https://other.invalid','Content-Type':'application/json'},body:'{}'});
  assert.equal(deniedOrigin.status,403);
  const call=async(op,body={})=>{
    const r=await fetch(base+'api/'+op+'?t='+secret,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data.result;
  };
  const bootstrap=await call('bootstrap');assert.equal(bootstrap.appVersion,'2.8.0');
  assert.equal(bootstrap.settings.automaticSafeMaintenance,false);
  const result=await call('run:start');assert.ok(result.run_id);assert.ok(result.tasks.length>=12);
  assert.ok(['Ready','Needs attention','Deferred','Incomplete'].includes(result.outcome));
  const list=await call('run:list');assert.equal(list[0].id,result.run_id);
  const pdf=await fetch(base+`api/report?t=${secret}&id=${result.run_id}&format=pdf`);assert.equal(pdf.status,200);
  const bytes=Buffer.from(await pdf.arrayBuffer());assert.equal(bytes.subarray(0,8).toString(),'%PDF-1.4');
  const unsafe=await fetch(base+`api/report?t=${secret}&id=../../bad&format=pdf`);assert.equal(unsafe.status,400);
  const blocked=await fetch(base+`api/repair:apply?t=${secret}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cache'})});
  assert.equal(blocked.status,400);
  const blockedAuthorised=await fetch(base+`api/repair:apply?t=${secret}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cache',authorised:true})});
  assert.equal(blockedAuthorised.status,400,'Browser transport cannot authorise system repairs even with a forged approval');
  const blockedUpdate=await fetch(base+`api/zoom:update?t=${secret}`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  assert.equal(blockedUpdate.status,400);
  const safeConfig=await call('store:update',{values:{advancedResetEnabled:true,automaticSafeMaintenance:true,automaticZoomUpdates:true}});
  assert.equal(safeConfig.advancedResetEnabled,false);
  assert.equal(safeConfig.automaticSafeMaintenance,false);
 } finally {proc.kill('SIGINT'); if(proc.exitCode===null) await once(proc,'exit').catch(()=>{}); fs.rmSync(dataDir,{recursive:true,force:true});}
});
