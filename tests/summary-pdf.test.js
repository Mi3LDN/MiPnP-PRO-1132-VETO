'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pdfSummary}=require('../core/summary-pdf');
test('branded summary always renders as exactly one PDF page with an embedded image',()=>{
 const p=pdfSummary({run_id:'sample',outcome:'Needs attention',started_at:'2026-12-17',finished_at:'2026-12-17',system:{os:'macOS',arch:'arm64'},zoom:{installed:true,version:'example'},tasks:Array.from({length:200},(_,i)=>({label:`Check ${i}`,status:'passed'})),checks:Array.from({length:100},(_,i)=>({name:`Check ${i}`,status:'warn',detail:'Needs attention'})),deferred:Array(70).fill('Could not verify network state')});
 assert.ok(p.subarray(0,8).toString().startsWith('%PDF-1.4'));
 assert.ok(p.includes(Buffer.from('/Count 1')));
 assert.ok(p.includes(Buffer.from('/Subtype /Image')));
 assert.ok(!p.includes(Buffer.from('/Count 2')));
});
