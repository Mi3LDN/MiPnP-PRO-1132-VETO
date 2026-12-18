'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
 platformReadiness, hardwareReadiness, recordingSpaceReadiness,
 powerReadiness, tempWriteCheck, meetingHealthChecks
} = require('../core/system-health');

test('OS compatibility is evaluated against documented Mac/Windows baselines', () => {
 assert.equal(platformReadiness('darwin','22.1.0').status,'pass');
 assert.equal(platformReadiness('darwin','18.0.0').status,'warn');
 assert.equal(platformReadiness('win32','10.0.26000').status,'pass');
 assert.equal(platformReadiness('win32','6.3.0').status,'warn');
});
test('hardware guidance distinguishes minimum and recommendation without claiming physical CPU count', () => {
 const low = hardwareReadiness({memoryGb:2, logicalCores:1});
 assert.equal(low[0].status,'warn'); assert.equal(low[1].status,'warn');
 const good = hardwareReadiness({memoryGb:16,logicalCores:8});
 assert.equal(good[0].status,'pass'); assert.match(good[1].detail,/not established/);
});
test('local recording headroom uses a warning threshold but never promises a duration', () => {
 assert.equal(recordingSpaceReadiness(null).status,'info');
 assert.equal(recordingSpaceReadiness(1.2).status,'warn');
 assert.equal(recordingSpaceReadiness(8).status,'info');
 assert.match(recordingSpaceReadiness(100).detail,/duration/);
});
test('battery advisories only warn for unplugged low-power conditions', () => {
 assert.equal(powerReadiness('Now drawing from \'Battery Power\'\n -InternalBattery-0 (id=8) 17%; discharging;','darwin').status,'warn');
 assert.equal(powerReadiness('Now drawing from \'AC Power\'\n -InternalBattery-0 (id=8) 17%; charging;','darwin').status,'pass');
 assert.equal(powerReadiness('18|1','win32').status,'warn');
 assert.equal(powerReadiness('18|2','win32').status,'pass');
});
test('temporary storage probe writes only an isolated test file and removes it', () => {
 const parent=fs.mkdtempSync(path.join(os.tmpdir(),'veto-health-test-'));
 try { const r=tempWriteCheck({tmpDir:parent}); assert.equal(r.status,'pass'); assert.deepEqual(fs.readdirSync(parent),[]); }
 finally {fs.rmSync(parent,{recursive:true,force:true});}
});
test('meeting health checks remain read-only and degrade gracefully without battery data', async () => {
 const list=await meetingHealthChecks({platform:'darwin',release:'22.0.0',memoryGb:16,logicalCores:8,freeGb:20,power:powerReadiness('')});
 assert.equal(list.length,6);
 assert.equal(list[0].status,'pass');
 assert.ok(list.every(x=>['pass','info','warn'].includes(x.status)));
 assert.ok(list.every(x=>!Object.hasOwn(x,'mac')&&!Object.hasOwn(x,'ip')));
});
test('source UI logs every health check in native execution ledger', () => {
 const engine=fs.readFileSync(path.join(__dirname,'../core/engine.js'),'utf8');
 for (const v of ['health-${check.id}', 'post-health-${check.id}']) assert.ok(engine.includes(v));
 const ui=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
 for (const v of ['os-support','power','recording-space','temp-write']) assert.ok(ui.includes(v));
});

test('health subchecks do not prematurely complete the recovery progress bar',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
 const engine=fs.readFileSync(path.join(__dirname,'../core/engine.js'),'utf8');
 assert.match(ui,/startsWith\('health-'\)/);
 assert.match(engine,/Math\.min\(96/);
});
