'use strict';
(() => {
const $ = id => document.getElementById(id);
const api = window.veto || null;
const browserMode = !api || api.transport === 'web';
const taskRows = new Map();          // task_id -> latest state; one console row per task
const checks = new Map();
let current = null, busy = false, starting = false, prefs = {}, backups = [], media = { camera:null, mic:null, ctx:null, raf:null, peak:0 }, runChoices = null, appUpdate = null;
const AUTOMATION_NAMES = { closeZoom:'Close Zoom', endMeeting:'End meeting', updates:'Zoom updates', cache:'Cache refresh', deep:'Advanced state refresh', launch:'Start Zoom when finished' };
const escapeHTML = v => String(v ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
// One colour rule everywhere: 100 green, 75-99 amber, below 75 red.
const toneFor = n => n === null || n === undefined || Number.isNaN(n) ? 'none' : n >= 100 ? 'pass' : n >= 75 ? 'warn' : 'fail';
function notify(message, error=false) {
  const div=document.createElement('div');div.className='notice'+(error?' error':'');div.textContent=message;$('notifications').append(div);setTimeout(()=>div.remove(),4800);
}
async function safeCall(fn,label='Task did not complete') {try{return await fn();}catch(error){notify(label+': '+(error?.message||error),true);return null;}}
function showProgress(n,label) {
 const pct=Math.max(0,Math.min(100,Math.round(n)));$('progress-fill').style.width=pct+'%';$('progress-track').setAttribute('aria-valuenow',String(pct));$('progress-label').textContent=pct+'%';
 $('progress-track').dataset.tone=toneFor(pct);
 if(label)$('current-task').textContent=label;
}
function showReadiness(score, outcome) {
 const has = Number.isFinite(score);
 $('readiness-score').textContent = has ? score : '—';
 $('meter').dataset.tone = toneFor(has ? score : null);
 $('meter').style.setProperty('--pct', has ? score : 0);
 $('result-status').textContent = outcome || 'Awaiting preflight';
 $('result-status').dataset.tone = toneFor(has ? score : null);
}
function mode(isRunning) {
 busy=isRunning;$('run-button').disabled=isRunning || !api;$('stop-button').hidden=!isRunning;
 document.body.classList.toggle('running',isRunning);
 $('run-button').classList.toggle('glow',!isRunning);$('run-button').classList.toggle('in-progress',isRunning);
 $('run-icon').innerHTML=`<use href="#${isRunning?'spinner':'play'}"/>`;$('run-icon').classList.toggle('spin',isRunning);
 $('run-label').textContent=isRunning?'Recovery in Progress...':'Start Complete Recovery';
 $('led').classList.toggle('active',isRunning);$('engine-status').textContent=isRunning?'ENGINE ACTIVE':current?.finished_at?'WORKFLOW FINISHED':'SYSTEM STANDBY';
 if(isRunning){$('hero-heading').innerHTML='Performing full recovery.<br><span>Watching every step.</span>';$('hero-description').textContent='Each task appears once in the console and updates in place. Meeting safety takes priority.';}
}
const STATES = ['passed','failed','warning','deferred','skipped','running'];
function renderConsole(){
 const search=$('log-search').value.trim().toLowerCase(),filter=$('log-filter').value;
 const rows=[...taskRows.values()].filter(r=>(filter==='all'||r.status===filter) && (!search||[r.label,r.detail,r.status].some(x=>String(x||'').toLowerCase().includes(search))));
 const box=$('console-rows'), stick=box.scrollTop+box.clientHeight>=box.scrollHeight-30;
 box.innerHTML=rows.length?rows.map(r=>{
  const stat=STATES.includes(r.status)?r.status:'skipped';
  const detail=r.status==='running'?'Running…':r.detail;
  const tag={passed:'PASS',failed:'FAIL',warning:'WARN',deferred:'HOLD',skipped:'SKIP',running:'RUN '}[stat];
  return `<div class="console-row ${stat}" data-task="${escapeHTML(r.id)}"><span class="time">[${escapeHTML(r.started)}]</span><span class="state ${stat}">[ ${tag} ]</span><div><div class="task-detail">${escapeHTML(r.label)}</div><div class="detail">${r.status==='running'?'<span class="caret">▌</span> ':'› '}${escapeHTML(detail)}</div></div><span class="duration">${r.status==='running'?'…':Number(r.elapsed||0)+'ms'}</span></div>`;
 }).join(''):`<div class="empty">${taskRows.size?'No tasks match this filter.':'Each task gets one row here. Its status and result update in place as it runs.'}</div>`;
 if(stick)box.scrollTop=box.scrollHeight;
 $('event-count').textContent=taskRows.size+' TASKS';
}
function updateCounts(){
 const done=[...taskRows.values()].filter(r=>r.status!=='running'&&!r.id.startsWith('health-')&&!r.id.startsWith('post-health-')&&r.id!=='report');
 if(busy)showProgress(Math.min(96,done.length/26*100),[...taskRows.values()].reverse().find(r=>r.status==='running')?.label||'Working');
 $('task-total').textContent=done.length;
 $('task-warnings').textContent=done.filter(r=>['warning','failed'].includes(r.status)).length;
}
function liveFeed(r){
 const text=r.status==='running'?`${r.label} — running…`:`${r.label} — ${r.status}: ${r.detail||''}`;
 $('live-text').textContent=text;$('live-line').dataset.state=r.status;
}
function showAutomations(choices){
 const on=Object.entries(choices||{}).filter(([k,v])=>v&&AUTOMATION_NAMES[k]).map(([k])=>AUTOMATION_NAMES[k]);
 $('live-automations').innerHTML=on.length?`<span class="la-label">${busy?'Running with':'Automations ready'}:</span>`+on.map(n=>`<span class="chip">${escapeHTML(n)}</span>`).join(''):'';
}
function addEvent(evt) {
 if(!evt || typeof evt!=='object' || !evt.task_id)return;
 const existing=taskRows.get(evt.task_id);
 const started=existing?.started || (evt.timestamp_utc||'').slice(11,19) || '--:--:--';
 taskRows.set(evt.task_id,{id:evt.task_id,label:evt.task_label||evt.task_id,status:evt.status,detail:evt.detail,elapsed:evt.elapsed_ms,started});
 if(busy)liveFeed(taskRows.get(evt.task_id));
 renderConsole();updateCounts();
}
function addManual(evt) {addEvent({task_id:'native-'+Date.now(),timestamp_utc:evt.at || new Date().toISOString(),task_label:evt.label||'Native operation',status:evt.status||'passed',detail:'Action recorded in local settings history',elapsed_ms:0});}
function onCheck(check){if(!check?.id)return;checks.set(check.id,check);setChecks();}
const CELLS=[['install','Zoom installation'],['zoom-update','Zoom version'],['dns','Network DNS'],['secure','Secure Zoom connectivity'],['running','Zoom closed'],['storage','Storage space'],['memory','Available memory'],['cache','Recoverable cache'],['os-support','OS compatibility'],['power','Battery / power'],['temp-write','Temporary storage'],['recording-space','Recording headroom'],['ram-target','RAM target'],['cpu-target','Processor guidance'],['latency','Latency to Zoom'],['jitter','Connection stability'],['bandwidth','Download speed']];
function setChecks(){
 $('preflight-checks').innerHTML=CELLS.map(([key,title])=>{
  const c=checks.get(key); const st=!c?'pending':c.status==='pass'?'pass':'fail';
  const word=!c?'Queued':st==='pass'?'Passed':c.status==='fail'?'Failed':'Needs attention';
  const tip=c?`${word}: ${c.detail||''}${c.recommendation?' — '+c.recommendation:''}`:'Queued';
  return `<div class="check-row ${st}" title="${escapeHTML(tip)}"><svg class="ci"><use href="#i-${key}"/></svg><span class="cname">${escapeHTML(title)}</span><svg class="cstat" role="img" aria-label="${escapeHTML(word)}"><use href="#st-${st}"/></svg></div>`;
 }).join('');
}
function showUpdate(r){if(!r?.latest)return;appUpdate=r;$('update-text').textContent=`MiPnP+ PRO ${r.latest} is available (you have ${r.current}).`;$('update-bar').hidden=browserMode;}
function osIconId(platform){return ['darwin','win32','linux'].includes(platform)?'os-'+platform:'os-web';}
// Official OS logo next to the computer symbol, only if the file exists in assets/brands/.
function showOsBrand(platform){
 const name={darwin:'apple',win32:'windows'}[platform];const img=$('os-brand');if(!name){img.hidden=true;return;}
 img.onload=()=>{img.hidden=false;document.querySelector('#os-info .os-icon').style.display='none';};img.onerror=()=>{if(img.src.endsWith('.png'))img.src=`../assets/brands/${name}.svg`;else img.hidden=true;};img.src=`../assets/brands/${name}.png`;img.alt=name==='apple'?'macOS':'Windows';
}
function showSystem(system, platform){
 if(!system)return;
 $('os-icon-use').setAttribute('href','#'+osIconId(platform||system.platform));showOsBrand(platform||system.platform);
 $('os-name').textContent=system.os||'Unknown OS';
 $('os-cpu').textContent=system.processor||[system.device,system.arch].filter(Boolean).join(', ');
}
function onStart(info){current=null;$('live-text').textContent='Starting full recovery sequence…';$('live-line').dataset.state='running';taskRows.clear();checks.clear();setChecks();renderConsole();$('report-outcome').textContent='Working…';$('report-explanation').textContent='The engine is recording each operation and will generate an automatic end-of-run report.';$('report-badge').textContent='RUNNING';$('report-badge').dataset.tone='none';$('summary-findings').hidden=true;$('run-ref').textContent='RUN '+String(info.run_id).slice(0,8).toUpperCase();mode(true);showReadiness(null,'Running…');showProgress(0,'Starting full recovery sequence');}
function onComplete(r){if(!r?.run_id)return;if(current?.run_id===r.run_id&&current?.finished_at)return;
 current=r;mode(false);showProgress(100,'Workflow completed');$('run-ref').textContent='RUN '+r.run_id.slice(0,8).toUpperCase();
 showReadiness(r.readiness_score, r.outcome||'Unverified');
 const tone=r.outcome==='Ready'?'pass':r.outcome==='Incomplete'?'fail':'warn';
 $('report-badge').textContent=(r.outcome||'INCOMPLETE').toUpperCase();$('report-badge').dataset.tone=tone;$('report-outcome').textContent=r.outcome||'Incomplete';$('report-outcome').dataset.tone=tone;
 $('hero-heading').innerHTML='Complete assessment.<br><span>Evidence in your hands.</span>';
 const tasks=(r.tasks||[]).filter(x=>!String(x.id).startsWith('health-')&&!String(x.id).startsWith('post-health-'));
 $('hero-description').textContent=`${tasks.length} tasks processed. ${r.changes?.length||0} recorded change${r.changes?.length===1?'':'s'}. Every completed run saves a PDF, text and JSON diagnostic bundle.`;
 $('task-total').textContent=tasks.length;$('task-warnings').textContent=tasks.filter(x=>['warning','failed'].includes(x.status)).length;$('task-changes').textContent=r.changes?.length||0;
 // summary cards
 $('sum-os-icon').setAttribute('href','#'+osIconId(r.system?.platform));
 $('sum-system').textContent=r.system?.os||'Unknown';$('sum-system-sub').textContent=r.system?.processor||r.system?.arch||'';
 $('sum-zoom').textContent=r.zoom?.installed?`Detected${r.zoom.version?' · v'+r.zoom.version:''}`:'Not detected';
 $('sum-zoom-sub').textContent=r.zoom?.update?.status==='current'?'Up to date':r.zoom?.update?.status==='update-available'?`Update ${r.zoom.update.latestVersion} available`:'Update status not verified';
 const cnt=s=>tasks.filter(x=>x.status===s).length, parts=[`${cnt('passed')} passed`];
 for(const [s,w] of [['skipped','skipped'],['deferred','deferred'],['warning','warnings'],['failed','failed']])if(cnt(s))parts.push(`${cnt(s)} ${w}`);
 $('sum-exec').textContent=parts.join(' · ');
 $('report-explanation').textContent=r.error ? `Run incomplete: ${r.error}` : r.outcome==='Ready' ? 'No outstanding items in the measured checks. Readiness does not guarantee a trouble-free meeting.' : 'Review the items below. Only verified changes are counted as completed.';
 const paragraphs=[];
 if(r.baseline_readiness_score!==null && r.post_readiness_score!==null && r.post_readiness_score!==undefined)paragraphs.push(`Readiness before repairs ${r.baseline_readiness_score}/100 → after repairs ${r.post_readiness_score}/100.`);
 for(const x of (r.checks||[]).filter(c=>['warn','fail'].includes(c.status)).slice(0,7))paragraphs.push(`ATTENTION: ${x.name} — ${x.detail}${x.recommendation ? ' / '+x.recommendation : ''}`);
 for(const x of (r.changes||[]))paragraphs.push(`CHANGE: ${x.action} — ${x.detail||''}`);
 for(const x of (r.deferred||[]))paragraphs.push(`DEFERRED: ${x}`);
 $('summary-findings').hidden=!paragraphs.length;$('summary-findings').textContent=paragraphs.join('\n');$('summary-findings').style.whiteSpace='pre-line';
 for(const id of ['open-pdf','export-json','export-txt','export-ansi','copy-support'])$(id).disabled=false;
 $('live-text').textContent=`Finished: ${r.outcome||'Incomplete'} · readiness ${r.readiness_score??'—'}/100 · ${r.changes?.length||0} change(s). Reports saved.`;$('live-line').dataset.state=tone==='pass'?'passed':tone==='fail'?'failed':'warning';
 setChecks();loadBackups();
}
// Pre-run prompt: every automation ticked by default; the user unticks what they don't want for this run.
const RUN_OPTIONS={closeZoom:['run-close','closeZoomFirst'],endMeeting:['run-end-meeting','__never_default__'],updates:['run-updates','automaticZoomUpdates'],cache:['run-cache','automaticSafeMaintenance'],deep:['run-deep','advancedResetEnabled'],launch:['run-launch','startZoomAfterCare']};
async function askRunOptions(){
 const dlg=$('run-dialog');
 for(const [,[id,key]] of Object.entries(RUN_OPTIONS))$(id).checked=key==='__never_default__'?false:prefs[key]!==false;
 const m=await (api.meetingStatus?api.meetingStatus().catch(()=>null):null);
 const inMeeting=!!m?.inMeeting;$('meeting-warning').hidden=!inMeeting;$('end-meeting-row').hidden=!inMeeting;
 return new Promise(resolve=>{
  const done=()=>{dlg.removeEventListener('close',done);if(dlg.returnValue!=='start')return resolve(null);const out={};for(const [k,[id]] of Object.entries(RUN_OPTIONS))out[k]=$(id).checked;resolve(out);};
  dlg.returnValue='';dlg.addEventListener('close',done);dlg.showModal();$('run-confirm').focus();
 });
}
// starting covers the meeting check and the start prompt too, so a double-click can't open a second start flow.
async function start(){if(!api||busy||starting)return;
 starting=true;
 try{
  let consent=null;
  if(!browserMode){consent=await askRunOptions();if(!consent)return;}
  runChoices=consent;
  taskRows.clear();checks.clear();setChecks();renderConsole();onStart({run_id:'starting'});showAutomations(consent||{});
  const result=await safeCall(()=>api.start(consent),'Recovery run failed');if(result)onComplete(result);else mode(false);
  const s=await safeCall(()=>api.settings(),'Settings unavailable');if(s){prefs=s;populatePreferences();}
  showAutomations(defaultChoices());
 }finally{starting=false;}
}
function defaultChoices(){const o={};for(const [k,[,key]] of Object.entries(RUN_OPTIONS))if(key!=='__never_default__')o[k]=prefs[key]!==false;return o;}
function supportSummary(r){
 const lines=[`MiPnP+ PRO diagnostic summary (for Zoom Support)`,`Run: ${r.run_id} · ${r.finished_at||r.started_at}`,`Result: ${r.outcome} · readiness ${r.readiness_score??'n/a'}/100`,
  `System: ${r.system?.os||'unknown'} · ${r.system?.processor||r.system?.arch||''}`,`Zoom: ${r.zoom?.installed?'installed v'+(r.zoom.version||'?'):'not detected'} · update ${r.zoom?.update?.status||'not checked'}`,
  `Network to Zoom: latency ${r.network_quality?.latency_ms??'n/a'} ms · jitter ${r.network_quality?.jitter_ms??'n/a'} ms · download ${r.network_quality?.download_mbps??'n/a'} Mbps`];
 const d=r.device_tests||{};lines.push(`Devices: `+['camera','mic','speaker'].map(k=>`${k==='mic'?'microphone':k} ${d[k]?(d[k].status==='pass'?'OK':'problem'):'not tested'}`).join(' · '));
 const issues=(r.checks||[]).filter(c=>['warn','fail'].includes(c.status));
 lines.push(issues.length?'Items needing attention:':'No failed checks.');for(const c of issues)lines.push(`- ${c.name}: ${c.detail}`);
 lines.push('Error 1132 note: this report covers the device only; account restrictions can only be reviewed by Zoom.');
 return lines.join('\n');
}
async function confirmWithinApp(title,detail){
 const modal=$('consent-dialog');$('consent-title').textContent=title;$('consent-description').textContent=detail;$('consent-checkbox').checked=false;
 return new Promise(resolve=>{const accept=()=>{$('consent-checkbox').checked?close(true):notify('Tick the authorisation checkbox before continuing.');};const decline=()=>close(false);const close=decision=>{modal.close();$('consent-accept').removeEventListener('click',accept);$('consent-decline').removeEventListener('click',decline);resolve(decision);};$('consent-accept').addEventListener('click',accept);$('consent-decline').addEventListener('click',decline);modal.showModal();});
}
const preferenceKeys={'pref-close':'closeZoomFirst','pref-updates':'automaticZoomUpdates','pref-cache':'automaticSafeMaintenance','pref-deep':'advancedResetEnabled','pref-launch':'startZoomAfterCare','pref-autostart':'diagnosticsAtLaunch','pref-background':'backgroundMonitoring','pref-reduced':'reduceMotion'};
function populatePreferences(){if(!busy)setTimeout(()=>showAutomations(defaultChoices()),0);for(const [id,key] of Object.entries(preferenceKeys))$(id).checked=!!prefs[key];document.body.classList.toggle('reduced-motion',!!prefs.reduceMotion);if(browserMode){for(const id of Object.keys(preferenceKeys))if(id!=='pref-reduced')$(id).disabled=true;}}
async function savePreference(id,checked){
 if(browserMode && id!=='pref-reduced'){notify('Native application required for system permissions.');populatePreferences();return;}
 const key=preferenceKeys[id];if(!key)return;
 const settings={[key]:checked};if(id==='pref-cache')settings.maintenanceConsent=checked;
 const result=await safeCall(()=>api.saveSettings(settings),'Setting could not be saved');if(result){prefs=result;populatePreferences();notify('Default updated. You can still change it in the start prompt.');}
 else populatePreferences();
}
async function loadBackups(){if(!api)return;const s=await safeCall(()=>api.settings(),'Unable to load recovery snapshots');if(!s)return;backups=s.backups||[];
 $('backups').innerHTML=backups.length?backups.slice().reverse().map(b=>`<div class="backup-entry"><span>${escapeHTML(b.label)} · ${escapeHTML(new Date(b.at).toLocaleString())}<br><small>${escapeHTML(b.id.slice(0,8))}</small></span><button data-restore="${escapeHTML(b.id)}">Restore</button></div>`).join(''):'No snapshots available. Approved repairs create backups before changing data.';
}
async function restore(id){if(browserMode)return notify('Restore requires the native desktop app.',true);if(!await confirmWithinApp('Restore recovery snapshot','Zoom must be closed. Existing newer files are never overwritten.'))return;
 const data=await safeCall(()=>api.restore(id),'Snapshot restoration failed');if(data?.ok){notify('Snapshot restored; rerun the complete workflow for independent verification.');loadBackups();}
}
function setDevice(id,on){$(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on));}
function recordDevice(device,status,detail){if(!api?.recordDeviceTest)return;safeCall(()=>api.recordDeviceTest(device,status,detail),'Device test result could not be saved');}
function stopMedia(){
 if(media.mic){const pct=Math.round(Math.min(100,media.peak*400));recordDevice('mic',pct>=3?'pass':'fail',pct>=3?`Peak level ${pct}%.`:'No sound detected from the microphone.');media.peak=0;}
 for(const t of [media.camera,media.mic])if(t)t.getTracks().forEach(x=>x.stop());media.camera=null;media.mic=null;
 if(media.ctx){media.ctx.close().catch(()=>{});media.ctx=null;}if(media.raf)cancelAnimationFrame(media.raf);media.raf=null;
 $('camera-preview').srcObject=null;$('camera-preview').hidden=true;$('mic-value').style.width='0%';$('media-message').textContent='Media devices are closed.';
 setDevice('test-camera',false);setDevice('test-mic',false);
}
async function camera(){if(media.camera){stopMedia();return;}
 try{media.camera=await navigator.mediaDevices.getUserMedia({video:true,audio:false});$('camera-preview').hidden=false;$('camera-preview').srcObject=media.camera;$('media-message').textContent='Camera preview active locally. Press the camera again to stop.';setDevice('test-camera',true);const st=media.camera.getVideoTracks()[0]?.getSettings?.()||{};recordDevice('camera','pass',st.width?`${st.width}x${st.height} video received.`:'Video received.');}catch(e){notify('Camera permission or test failure: '+e.message,true);recordDevice('camera','fail',`Camera unavailable: ${e.name||e.message}`);}
}
async function microphone(){if(media.mic){stopMedia();return;}
 try{media.mic=await navigator.mediaDevices.getUserMedia({audio:true,video:false});const ctx=new AudioContext(),analyser=ctx.createAnalyser();media.ctx=ctx;ctx.createMediaStreamSource(media.mic).connect(analyser);const arr=new Uint8Array(analyser.fftSize);const frame=()=>{if(!media.mic)return;analyser.getByteTimeDomainData(arr);const p=Math.sqrt(arr.reduce((a,x)=>a+((x-128)/128)**2,0)/arr.length);media.peak=Math.max(media.peak,p);$('mic-value').style.width=Math.min(100,p*400)+'%';media.raf=requestAnimationFrame(frame);};frame();$('media-message').textContent='Microphone level test active locally. Press the microphone again to stop.';setDevice('test-mic',true);}catch(e){notify('Microphone permission or test failure: '+e.message,true);recordDevice('mic','fail',`Microphone unavailable: ${e.name||e.message}`);}
}
async function speaker(){try{const ctx=new AudioContext();const osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=510;gain.gain.value=.035;osc.connect(gain);gain.connect(ctx.destination);setDevice('test-speaker',true);osc.start();osc.stop(ctx.currentTime+1.2);osc.onended=()=>{ctx.close();setDevice('test-speaker',false);$('speaker-confirm').hidden=false;};}catch(e){notify('Audio test unavailable: '+e.message,true);setDevice('test-speaker',false);}}
async function init(){
 setChecks();
 $('log-search').addEventListener('input',renderConsole);$('log-filter').addEventListener('change',renderConsole);
 $('copy-console').addEventListener('click',async()=>{const data=[...taskRows.values()].map(r=>`${r.started} [${r.status}] ${r.label}: ${r.detail}`).join('\n');try{await navigator.clipboard.writeText(data);notify('Console copied to clipboard.');}catch{notify('Clipboard permission denied. Use report export.',true);}});
 $('run-button').addEventListener('click',start);$('stop-button').addEventListener('click',()=>safeCall(()=>api.cancel(),'Stop could not be requested'));
 $('settings-button').addEventListener('click',()=>{$('settings-drawer').hidden=!$('settings-drawer').hidden;});$('close-settings').addEventListener('click',()=>{$('settings-drawer').hidden=true;});
 $('help-button').addEventListener('click',()=>$('help-dialog').showModal());$('help-close').addEventListener('click',()=>$('help-dialog').close());
 $('help-update').addEventListener('click',async()=>{if(!api?.checkAppUpdate)return;const r=await safeCall(()=>api.checkAppUpdate(),'Update check failed');if(!r)return;if(r.status==='available')showUpdate(r);else notify(r.status==='current'?`MiPnP+ PRO ${r.current} is up to date.`:r.status==='not-configured'?'Update checks are not configured for this build yet.':'Could not check for updates right now.');});
 $('help-1132').addEventListener('click',()=>api&&safeCall(()=>api.openLink('error1132'),'Link could not be opened'));
 $('help-support').addEventListener('click',()=>api&&safeCall(()=>api.openLink('support'),'Link could not be opened'));
 for(const id of Object.keys(preferenceKeys))$(id).addEventListener('change',e=>savePreference(id,e.target.checked));
 $('open-pdf').addEventListener('click',()=>current&&safeCall(()=>api.openReport(current.run_id,'pdf')));
 $('export-json').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'json')));
 $('export-txt').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'txt')));
 $('export-ansi').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'ansi')));
 $('copy-support').addEventListener('click',async()=>{if(!current)return;try{await navigator.clipboard.writeText(supportSummary(current));notify('Summary copied. Paste it into your Zoom Support request.');}catch{notify('Clipboard permission denied. Use Export text log instead.',true);}});
 $('speaker-yes').addEventListener('click',()=>{$('speaker-confirm').hidden=true;recordDevice('speaker','pass','Test tone heard.');notify('Speaker test saved.');});
 $('speaker-no').addEventListener('click',()=>{$('speaker-confirm').hidden=true;recordDevice('speaker','fail','Test tone not heard.');notify('Speaker problem saved. Check output device and volume.',true);});
 $('update-open').addEventListener('click',()=>safeCall(()=>api.openAppUpdate(),'Update page could not be opened'));$('update-dismiss').addEventListener('click',()=>{$('update-bar').hidden=true;});
 $('backups').addEventListener('click',e=>{const btn=e.target.closest('[data-restore]');if(btn)restore(btn.dataset.restore);});
 $('open-extension').addEventListener('click',()=>{if(browserMode||!api?.openExtensionFolder)return notify('The bundled extension is opened from the desktop app.');safeCall(()=>api.openExtensionFolder(),'Extension folder could not be opened');});
 $('test-camera').addEventListener('click',camera);$('test-mic').addEventListener('click',microphone);$('test-speaker').addEventListener('click',speaker);window.addEventListener('beforeunload',stopMedia);
 if(!api){$('os-name').textContent='Static preview';$('run-button').disabled=true;notify('Launch the desktop application to activate real diagnostics.');return;}
 if(browserMode){$('browser-notice').hidden=false;for(const id of ['test-camera','test-mic','test-speaker'])$(id).disabled=true;}
 api.onTask(addEvent);api.onCheck(onCheck);api.onStart(onStart);api.onComplete(onComplete);
 api.onToast(e=>notify(e.title+': '+e.body,e.level==='error'));api.onManual(addManual);if(api.onAppUpdate)api.onAppUpdate(showUpdate);
 const data=await safeCall(()=>api.bootstrap(),'Could not access the diagnostic service');if(!data)return;
 showSystem(data.system,data.platform);if(data.appVersion)$('build-number').textContent='v'+data.appVersion;
 prefs=data.settings||{};populatePreferences();if(data.currentRun?.finished_at)onComplete(data.currentRun);loadBackups();
 if(prefs.diagnosticsAtLaunch)start();
}
document.addEventListener('DOMContentLoaded',init);
})();
