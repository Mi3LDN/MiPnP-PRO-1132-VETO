'use strict';
(() => {
const $ = id => document.getElementById(id);
const api = window.veto || null;
const browserMode = !api || api.transport === 'web';
const I18N = window.MiI18n;
const taskRows = new Map();          // task_id -> latest state; one console row per task
const checks = new Map();
let current = null, busy = false, starting = false, prefs = {}, backups = [], media = { camera:null, mic:null, ctx:null, raf:null, peak:0 }, runChoices = null, appUpdate = null, systemInfo = null;
// ---- language
let L = I18N.translator(null);                       // current interface language
const EN = I18N.translator(null);                    // English, for reports when the user keeps them in English
const t = (s, ...a) => L.t(s, ...a);                 // English template -> current language
const tr = s => L.tr(s);                             // whole English message (from the engine) -> current language
// Single source of appearance truth. Removing data-theme means following OS automatically.
const THEME_MODES = ['system','light','dark'];
let themePref = 'system';
function applyTheme(next){
  const theme = THEME_MODES.includes(next) ? next : 'system';
  themePref = theme;
  if(theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme',theme);
  const selector = $('pref-theme');
  if(selector) selector.value = theme;
}
const AUTOMATION_NAMES = { closeZoom:'Close Zoom', endMeeting:'End meeting', updates:'Zoom updates', cache:'Cache refresh', deep:'Advanced state refresh', launch:'Start Zoom when finished' };
const escapeHTML = v => String(v ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
// One colour rule everywhere: 100 green, 75-99 amber, below 75 red.
const toneFor = n => n === null || n === undefined || Number.isNaN(n) ? 'none' : n >= 100 ? 'pass' : n >= 75 ? 'warn' : 'fail';
function notify(message, error=false) {
  const div=document.createElement('div');div.className='notice'+(error?' error':'');div.textContent=message;$('notifications').append(div);setTimeout(()=>div.remove(),4800);
}
async function safeCall(fn,label='Task did not complete') {try{return await fn();}catch(error){notify(t(label)+': '+tr(error?.message||String(error)),true);return null;}}

// ---- static page text: every text node and label is translated from its original English
const originals = new WeakMap(), attrOriginals = new WeakMap();
const ATTRS = ['title','aria-label','placeholder','alt'];
function translateStatic(root=document.body){
 const walk=node=>{
  if(node.nodeType===3){if(!originals.has(node))originals.set(node,node.nodeValue);const en=originals.get(node);if(en.trim())node.nodeValue=tr(en);return;}
  if(node.nodeType!==1)return;
  if(node.closest('[translate="no"]')||['SCRIPT','STYLE','svg','SVG'].includes(node.nodeName))return;
  if(node.dataset.dyn!==undefined)return;                 // filled by code, translated there
  const saved=attrOriginals.get(node)||{};
  for(const a of ATTRS)if(node.hasAttribute(a)){if(!(a in saved))saved[a]=node.getAttribute(a);node.setAttribute(a,tr(saved[a]));}
  attrOriginals.set(node,saved);
  if(node.hasAttribute('data-i18n-html')){                // sentence with inline markup, translated as one unit (catalogue text is ours)
   if(!('html' in saved))saved.html=node.innerHTML.replace(/\s+/g,' ').trim();node.innerHTML=tr(saved.html);return;}
  for(const c of [...node.childNodes])walk(c);
 };
 walk(root);
}
function loadLocale(code){
 return new Promise(resolve=>{
  if(code==='en'||!I18N.isSupported(code))return resolve(null);
  const have=(window.MIPNP_LOCALES||{})[code];if(have)return resolve(have);
  const s=document.createElement('script');s.src=`../locales/${code}.js`;s.onload=()=>resolve((window.MIPNP_LOCALES||{})[code]||null);s.onerror=()=>resolve(null);document.head.append(s);
 });
}
async function applyLanguage(code){
 const data=await loadLocale(code);L=I18N.translator(data);
 document.documentElement.lang=L.code;document.documentElement.dir=L.dir;
 translateStatic();refreshDynamic();
}
function refreshDynamic(){
 setChecks();renderConsole();mode(busy);showAutomations(busy?runChoices:defaultChoices());
 if(current?.finished_at)onComplete(current,true);else idleText();
 if(systemInfo)showSystem(systemInfo.system,systemInfo.platform);
 summaryCounts();populatePreferences();renderBackups();
}
// First-launch prompt: the system language is preselected; picking a tile switches the app immediately.
function languageTiles(selected,detected){
 $('lang-grid').innerHTML=I18N.LANGS.map(l=>`<button type="button" class="lang-tile${l.code===selected?' sel':''}" data-lang="${l.code}" aria-pressed="${l.code===selected}"><span class="lt-native" lang="${l.code}"${l.dir?` dir="${l.dir}"`:''}>${escapeHTML(l.name)}</span><span class="lt-en">${escapeHTML(t(l.english))}</span>${l.code===detected?`<span class="lt-auto">${escapeHTML(t('Detected'))}</span>`:''}<svg class="lt-tick" aria-hidden="true"><use href="#st-pass"/></svg></button>`).join('');
 $('lang-continue').textContent=t('Continue in {0}',I18N.info(selected).name);
}
function askLanguage(detected){
 const dlg=$('lang-dialog');let chosen=detected;
 languageTiles(chosen,detected);
 return new Promise(resolve=>{
  const pick=async e=>{const b=e.target.closest('[data-lang]');if(!b)return;chosen=b.dataset.lang;await applyLanguage(chosen);languageTiles(chosen,detected);};
  $('lang-grid').addEventListener('click',pick);
  dlg.addEventListener('cancel',e=>e.preventDefault());
  $('lang-continue').onclick=()=>{$('lang-grid').removeEventListener('click',pick);dlg.close();resolve(chosen);};
  dlg.showModal();
 });
}
async function saveLanguage(code){
 if(api&&!browserMode){const r=await safeCall(()=>api.saveSettings({language:code}),'Setting could not be saved');if(r)prefs=r;}
 else prefs.language=code;
}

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
 $('result-status').textContent = outcome ? tr(outcome) : t('Awaiting preflight');
 $('result-status').dataset.tone = toneFor(has ? score : null);
}
function mode(isRunning) {
 busy=isRunning;$('run-button').disabled=isRunning || !api;$('stop-button').hidden=!isRunning;
 document.body.classList.toggle('running',isRunning);
 $('run-button').classList.toggle('glow',!isRunning);$('run-button').classList.toggle('in-progress',isRunning);
 $('run-icon').innerHTML=`<use href="#${isRunning?'spinner':'play'}"/>`;$('run-icon').classList.toggle('spin',isRunning);
 $('run-label').textContent=isRunning?t('Recovery in Progress...'):t('Start Complete Recovery');
 $('led').classList.toggle('active',isRunning);$('engine-status').textContent=isRunning?t('ENGINE ACTIVE'):current?.finished_at?t('WORKFLOW FINISHED'):t('SYSTEM STANDBY');
 if(isRunning){$('hero-heading').innerHTML=heading(t('Performing full recovery.'),t('Watching every step.'));$('hero-description').textContent=t('Each task appears once in the console and updates in place. Meeting safety takes priority.');}
}
const heading=(a,b)=>`${escapeHTML(a)}<br><span>${escapeHTML(b)}</span>`;
function idleText(){
 if(busy||current?.finished_at)return;
 $('hero-heading').innerHTML=heading(t('Full Zoom recovery.'),t('One controlled process.'));
 $('hero-description').textContent=t('MiPnP+ PRO closes Zoom, runs a full preflight, applies the repairs you approve, and writes a complete report. Every action is logged.');
 $('run-ref').textContent=t('NOT STARTED');
 if(!taskRows.size){$('live-text').textContent=t('Ready. Press Start Complete Recovery to choose this run’s automations.');$('current-task').textContent=t('No task in progress');showReadiness(null,null);}
 $('report-outcome').textContent=t('Not yet assessed');$('report-badge').textContent=t('AWAITING RUN');
 $('report-explanation').textContent=t('The end-of-run result will appear here, with every changed setting, verification outcome, deferred step and backup reference.');
}
const STATES = ['passed','failed','warning','deferred','skipped','running'];
const STATUS_WORD = {passed:'passed',failed:'failed',warning:'warning',deferred:'deferred',skipped:'skipped',running:'running'};
function renderConsole(){
 const search=$('log-search').value.trim().toLowerCase(),filter=$('log-filter').value;
 const rows=[...taskRows.values()].filter(r=>(filter==='all'||r.status===filter) && (!search||[tr(r.label),tr(r.detail),t(STATUS_WORD[r.status]||'skipped')].some(x=>String(x||'').toLowerCase().includes(search))));
 const box=$('console-rows'), stick=box.scrollTop+box.clientHeight>=box.scrollHeight-30;
 box.innerHTML=rows.length?rows.map(r=>{
  const stat=STATES.includes(r.status)?r.status:'skipped';
  const detail=r.status==='running'?t('Running…'):tr(r.detail);
  const tag={passed:'PASS',failed:'FAIL',warning:'WARN',deferred:'HOLD',skipped:'SKIP',running:'RUN '}[stat];
  return `<div class="console-row ${stat}" data-task="${escapeHTML(r.id)}"><span class="time">[${escapeHTML(r.started)}]</span><span class="state ${stat}" title="${escapeHTML(t(STATUS_WORD[stat]))}">[ ${tag} ]</span><div><div class="task-detail">${escapeHTML(tr(r.label))}</div><div class="detail">${r.status==='running'?'<span class="caret">▌</span> ':'› '}${escapeHTML(detail)}</div></div><span class="duration">${r.status==='running'?'…':Number(r.elapsed||0)+'ms'}</span></div>`;
 }).join(''):`<div class="empty">${escapeHTML(taskRows.size?t('No tasks match this filter.'):t('Each task gets one row here. Its status and result update in place as it runs.'))}</div>`;
 if(stick)box.scrollTop=box.scrollHeight;
 $('event-count').textContent=t('{0} TASKS',taskRows.size);
}
function summaryCounts(total,warn,changes){
 const box=$('sum-exec-sub');if(total!==undefined)box.dataset.n=JSON.stringify([total,warn,changes]);
 const [a,b,c]=JSON.parse(box.dataset.n||'[0,0,0]');box.textContent=t('Tasks: {0} · warnings: {1} · changes: {2}',a,b,c);
}
function updateCounts(){
 const done=[...taskRows.values()].filter(r=>r.status!=='running'&&!r.id.startsWith('health-')&&!r.id.startsWith('post-health-')&&r.id!=='report');
 if(busy)showProgress(Math.min(96,done.length/26*100),tr([...taskRows.values()].reverse().find(r=>r.status==='running')?.label)||t('Working'));
 summaryCounts(done.length,done.filter(r=>['warning','failed'].includes(r.status)).length,0);
}
function liveFeed(r){
 const text=r.status==='running'?t('{0} — running…',tr(r.label)):t('{0} — {1}: {2}',tr(r.label),t(STATUS_WORD[r.status]||r.status),tr(r.detail||''));
 $('live-text').textContent=text;$('live-line').dataset.state=r.status;
}
function showAutomations(choices){
 const on=Object.entries(choices||{}).filter(([k,v])=>v&&AUTOMATION_NAMES[k]).map(([k])=>t(AUTOMATION_NAMES[k]));
 $('live-automations').innerHTML=on.length?`<span class="la-label">${escapeHTML(busy?t('Running with:'):t('Automations ready:'))}</span>`+on.map(n=>`<span class="chip">${escapeHTML(n)}</span>`).join(''):'';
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
  const word=t(!c?'Queued':st==='pass'?'Passed':c.status==='fail'?'Failed':'Needs attention');
  const tip=c?`${word}: ${tr(c.detail||'')}${c.recommendation?' — '+tr(c.recommendation):''}`:word;
  return `<div class="check-row ${st}" title="${escapeHTML(tip)}"><svg class="ci"><use href="#i-${key}"/></svg><span class="cname">${escapeHTML(t(title))}</span><svg class="cstat" role="img" aria-label="${escapeHTML(word)}"><use href="#st-${st}"/></svg></div>`;
 }).join('');
}
function showUpdate(r){if(!r?.latest)return;appUpdate=r;$('update-text').textContent=t('MiPnP+ PRO {0} is available (you have {1}).',r.latest,r.current);$('update-bar').hidden=browserMode;}
function osIconId(platform){return ['darwin','win32','linux'].includes(platform)?'os-'+platform:'os-web';}
// Official OS logo next to the OS name, only if the file exists in assets/brands/.
function showOsBrand(platform){
 const name={darwin:'apple',win32:'windows'}[platform];const img=$('os-brand');if(!name){img.hidden=true;return;}
 img.onload=()=>{img.hidden=false;document.querySelector('#os-info .os-icon').style.display='none';};img.onerror=()=>{if(img.src.endsWith('.png'))img.src=`../assets/brands/${name}.svg`;else img.hidden=true;};img.src=`../assets/brands/${name}.png`;img.alt=name==='apple'?'macOS':'Windows';
}
function showSystem(system, platform){
 if(!system)return;systemInfo={system,platform};
 $('os-icon-use').setAttribute('href','#'+osIconId(platform||system.platform));showOsBrand(platform||system.platform);
 $('os-name').textContent=system.os||t('Unknown OS');
 $('os-cpu').textContent=tr(system.processor||[system.device,system.arch].filter(Boolean).join(', '));
}
function onStart(info){current=null;$('live-text').textContent=t('Starting full recovery sequence…');$('live-line').dataset.state='running';taskRows.clear();checks.clear();setChecks();renderConsole();$('report-outcome').textContent=t('Working…');$('report-explanation').textContent=t('The engine is recording each operation and will generate an automatic end-of-run report.');$('report-badge').textContent=t('RUNNING');$('report-badge').dataset.tone='none';$('summary-findings').hidden=true;$('run-ref').textContent=t('RUN {0}',String(info.run_id).slice(0,8).toUpperCase());mode(true);showReadiness(null,'Running…');showProgress(0,t('Starting full recovery sequence'));}
function onComplete(r,redraw=false){if(!r?.run_id)return;if(!redraw&&current?.run_id===r.run_id&&current?.finished_at)return;
 current=r;mode(false);showProgress(100,t('Workflow completed'));$('run-ref').textContent=t('RUN {0}',r.run_id.slice(0,8).toUpperCase());
 showReadiness(r.readiness_score, r.outcome||'Unverified');
 const tone=r.outcome==='Ready'?'pass':r.outcome==='Incomplete'?'fail':'warn';
 $('report-badge').textContent=tr(r.outcome||'Incomplete').toLocaleUpperCase(L.code);$('report-badge').dataset.tone=tone;$('report-outcome').textContent=tr(r.outcome||'Incomplete');$('report-outcome').dataset.tone=tone;
 $('hero-heading').innerHTML=heading(t('Complete assessment.'),t('Evidence in your hands.'));
 const tasks=(r.tasks||[]).filter(x=>!String(x.id).startsWith('health-')&&!String(x.id).startsWith('post-health-'));
 const nChanges=r.changes?.length||0;
 $('hero-description').textContent=t('Tasks processed: {0} · changes recorded: {1}. Every completed run saves a PDF, text and JSON diagnostic bundle.',tasks.length,nChanges);
 summaryCounts(tasks.length,tasks.filter(x=>['warning','failed'].includes(x.status)).length,nChanges);
 // summary cards
 $('sum-os-icon').setAttribute('href','#'+osIconId(r.system?.platform));
 $('sum-system').textContent=r.system?.os||t('Unknown');$('sum-system-sub').textContent=tr(r.system?.processor||r.system?.arch||'');
 $('sum-zoom').textContent=r.zoom?.installed?(r.zoom.version?t('Detected · v{0}',r.zoom.version):t('Detected')):t('Not detected');
 $('sum-zoom-sub').textContent=r.zoom?.update?.status==='current'?t('Up to date'):r.zoom?.update?.status==='update-available'?t('Update {0} available',r.zoom.update.latestVersion):t('Update status not verified');
 const cnt=s=>tasks.filter(x=>x.status===s).length, parts=[t('{0} passed',cnt('passed'))];
 for(const [s,w] of [['skipped','{0} skipped'],['deferred','{0} deferred'],['warning','{0} warnings'],['failed','{0} failed']])if(cnt(s))parts.push(t(w,cnt(s)));
 $('sum-exec').textContent=parts.join(' · ');
 $('report-explanation').textContent=r.error ? t('Run incomplete: {0}',tr(r.error)) : r.outcome==='Ready' ? t('No outstanding items in the measured checks. Readiness does not guarantee a trouble-free meeting.') : t('Review the items below. Only verified changes are counted as completed.');
 const paragraphs=[];
 if(r.baseline_readiness_score!==null && r.post_readiness_score!==null && r.post_readiness_score!==undefined)paragraphs.push(t('Readiness before repairs {0}/100 → after repairs {1}/100.',r.baseline_readiness_score,r.post_readiness_score));
 for(const x of (r.checks||[]).filter(c=>['warn','fail'].includes(c.status)).slice(0,7))paragraphs.push(`${t('ATTENTION')}: ${tr(x.name)} — ${tr(x.detail)}${x.recommendation ? ' / '+tr(x.recommendation) : ''}`);
 for(const x of (r.changes||[]))paragraphs.push(`${t('CHANGE')}: ${tr(x.action)} — ${tr(x.detail||'')}`);
 for(const x of (r.deferred||[]))paragraphs.push(`${t('DEFERRED')}: ${tr(x)}`);
 $('summary-findings').hidden=!paragraphs.length;$('summary-findings').textContent=paragraphs.join('\n');$('summary-findings').style.whiteSpace='pre-line';
 for(const id of ['open-pdf','export-json','export-txt','export-ansi','copy-support'])$(id).disabled=false;
 $('live-text').textContent=t('Finished: {0} · readiness {1}/100 · changes: {2}. Reports saved.',tr(r.outcome||'Incomplete'),r.readiness_score??'—',nChanges);$('live-line').dataset.state=tone==='pass'?'passed':tone==='fail'?'failed':'warning';
 setChecks();if(!redraw)loadBackups();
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
// Copy for Zoom Support: in the app language, or English if "Reports in English" is on.
function supportSummary(r){
 const R=prefs.reportsInEnglish?EN:L, rt=(s,...a)=>R.t(s,...a), rr=s=>R.tr(s);
 const lines=[rt('MiPnP+ PRO diagnostic summary (for Zoom Support)'),rt('Run: {0} · {1}',r.run_id,r.finished_at||r.started_at),rt('Result: {0} · readiness {1}/100',rr(r.outcome),r.readiness_score??'n/a'),
  rt('System: {0} · {1}',r.system?.os||rt('unknown'),rr(r.system?.processor||r.system?.arch||'')),rt('Zoom: {0} · update {1}',r.zoom?.installed?rt('installed v{0}',r.zoom.version||'?'):rt('not detected'),rr(r.zoom?.update?.status||'not checked')),
  rt('Network to Zoom: latency {0} ms · jitter {1} ms · download {2} Mbps',r.network_quality?.latency_ms??'n/a',r.network_quality?.jitter_ms??'n/a',r.network_quality?.download_mbps??'n/a')];
 const d=r.device_tests||{},dev={camera:'camera',mic:'microphone',speaker:'speaker'};
 lines.push(rt('Devices: {0}',['camera','mic','speaker'].map(k=>rt('{0} {1}',rt(dev[k]),rt(d[k]?(d[k].status==='pass'?'OK':'problem'):'not tested'))).join(' · ')));
 const issues=(r.checks||[]).filter(c=>['warn','fail'].includes(c.status));
 lines.push(issues.length?rt('Items needing attention:'):rt('No failed checks.'));for(const c of issues)lines.push(`- ${rr(c.name)}: ${rr(c.detail)}`);
 lines.push(rt('Error 1132 note: this report covers the device only; account restrictions can only be reviewed by Zoom.'));
 return lines.join('\n');
}
async function confirmWithinApp(title,detail){
 const modal=$('consent-dialog');$('consent-title').textContent=t(title);$('consent-description').textContent=t(detail);$('consent-checkbox').checked=false;
 return new Promise(resolve=>{const accept=()=>{$('consent-checkbox').checked?close(true):notify(t('Tick the authorisation checkbox before continuing.'));};const decline=()=>close(false);const close=decision=>{modal.close();$('consent-accept').removeEventListener('click',accept);$('consent-decline').removeEventListener('click',decline);resolve(decision);};$('consent-accept').addEventListener('click',accept);$('consent-decline').addEventListener('click',decline);modal.showModal();});
}
const preferenceKeys={'pref-close':'closeZoomFirst','pref-updates':'automaticZoomUpdates','pref-cache':'automaticSafeMaintenance','pref-deep':'advancedResetEnabled','pref-launch':'startZoomAfterCare','pref-autostart':'diagnosticsAtLaunch','pref-background':'backgroundMonitoring','pref-reduced':'reduceMotion','pref-report-en':'reportsInEnglish'};
function populatePreferences(){applyTheme(prefs.theme||'system');if(!busy)setTimeout(()=>showAutomations(defaultChoices()),0);for(const [id,key] of Object.entries(preferenceKeys))$(id).checked=!!prefs[key];document.body.classList.toggle('reduced-motion',!!prefs.reduceMotion);
 const sel=$('pref-language');sel.innerHTML=I18N.LANGS.map(l=>`<option value="${l.code}"${l.code===L.code?' selected':''}>${escapeHTML(l.name)}${l.code===L.code?'':' · '+escapeHTML(t(l.english))}</option>`).join('');
 if(browserMode){for(const id of Object.keys(preferenceKeys))if(id!=='pref-reduced')$(id).disabled=true;}}
async function savePreference(id,checked){
 if(browserMode && id!=='pref-reduced'){notify(t('Native application required for system permissions.'));populatePreferences();return;}
 const key=preferenceKeys[id];if(!key)return;
 const settings={[key]:checked};if(id==='pref-cache')settings.maintenanceConsent=checked;
 const result=await safeCall(()=>api.saveSettings(settings),'Setting could not be saved');if(result){prefs=result;populatePreferences();notify(t(id==='pref-report-en'?'Report language updated. It applies to the next report.':'Default updated. You can still change it in the start prompt.'));}
 else populatePreferences();
}
async function loadBackups(){if(!api)return;const s=await safeCall(()=>api.settings(),'Unable to load recovery snapshots');if(!s)return;backups=s.backups||[];renderBackups();}
function renderBackups(){
 $('backups').innerHTML=backups.length?backups.slice().reverse().map(b=>`<div class="backup-entry"><span>${escapeHTML(tr(b.label))} · ${escapeHTML(new Date(b.at).toLocaleString(L.code))}<br><small>${escapeHTML(b.id.slice(0,8))}</small></span><button data-restore="${escapeHTML(b.id)}">${escapeHTML(t('Restore'))}</button></div>`).join(''):escapeHTML(t('No snapshots available. Approved repairs create backups before changing data.'));
}
async function restore(id){if(browserMode)return notify(t('Restore requires the native desktop app.'),true);if(!await confirmWithinApp('Restore recovery snapshot','Zoom must be closed. Existing newer files are never overwritten.'))return;
 const data=await safeCall(()=>api.restore(id),'Snapshot restoration failed');if(data?.ok){notify(t('Snapshot restored; rerun the complete workflow for independent verification.'));loadBackups();}
}
function setDevice(id,on){$(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on));}
function recordDevice(device,status,detail){if(!api?.recordDeviceTest)return;safeCall(()=>api.recordDeviceTest(device,status,detail),'Device test result could not be saved');}
function stopMedia(){
 if(media.mic){const pct=Math.round(Math.min(100,media.peak*400));recordDevice('mic',pct>=3?'pass':'fail',pct>=3?EN.t('Peak level {0}%.',pct):'No sound detected from the microphone.');media.peak=0;}
 for(const x of [media.camera,media.mic])if(x)x.getTracks().forEach(y=>y.stop());media.camera=null;media.mic=null;
 if(media.ctx){media.ctx.close().catch(()=>{});media.ctx=null;}if(media.raf)cancelAnimationFrame(media.raf);media.raf=null;
 $('camera-preview').srcObject=null;$('camera-preview').hidden=true;$('mic-value').style.width='0%';$('media-message').textContent=t('Media devices are closed.');
 setDevice('test-camera',false);setDevice('test-mic',false);
}
async function camera(){if(media.camera){stopMedia();return;}
 try{media.camera=await navigator.mediaDevices.getUserMedia({video:true,audio:false});$('camera-preview').hidden=false;$('camera-preview').srcObject=media.camera;$('media-message').textContent=t('Camera preview active locally. Press the camera again to stop.');setDevice('test-camera',true);const st=media.camera.getVideoTracks()[0]?.getSettings?.()||{};recordDevice('camera','pass',st.width?EN.t('{0}x{1} video received.',st.width,st.height):'Video received.');}catch(e){notify(t('Camera permission or test failure: {0}',e.message),true);recordDevice('camera','fail',EN.t('Camera unavailable: {0}',e.name||e.message));}
}
async function microphone(){if(media.mic){stopMedia();return;}
 try{media.mic=await navigator.mediaDevices.getUserMedia({audio:true,video:false});const ctx=new AudioContext(),analyser=ctx.createAnalyser();media.ctx=ctx;ctx.createMediaStreamSource(media.mic).connect(analyser);const arr=new Uint8Array(analyser.fftSize);const frame=()=>{if(!media.mic)return;analyser.getByteTimeDomainData(arr);const p=Math.sqrt(arr.reduce((a,x)=>a+((x-128)/128)**2,0)/arr.length);media.peak=Math.max(media.peak,p);$('mic-value').style.width=Math.min(100,p*400)+'%';media.raf=requestAnimationFrame(frame);};frame();$('media-message').textContent=t('Microphone level test active locally. Press the microphone again to stop.');setDevice('test-mic',true);}catch(e){notify(t('Microphone permission or test failure: {0}',e.message),true);recordDevice('mic','fail',EN.t('Microphone unavailable: {0}',e.name||e.message));}
}
async function speaker(){try{const ctx=new AudioContext();const osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=510;gain.gain.value=.035;osc.connect(gain);gain.connect(ctx.destination);setDevice('test-speaker',true);osc.start();osc.stop(ctx.currentTime+1.2);osc.onended=()=>{ctx.close();setDevice('test-speaker',false);$('speaker-confirm').hidden=false;};}catch(e){notify(t('Audio test unavailable: {0}',e.message),true);setDevice('test-speaker',false);}}
async function init(){
 setChecks();summaryCounts(0,0,0);
 $('log-search').addEventListener('input',renderConsole);$('log-filter').addEventListener('change',renderConsole);
 $('copy-console').addEventListener('click',async()=>{const data=[...taskRows.values()].map(r=>`${r.started} [${t(STATUS_WORD[r.status]||r.status)}] ${tr(r.label)}: ${tr(r.detail)}`).join('\n');try{await navigator.clipboard.writeText(data);notify(t('Console copied to clipboard.'));}catch{notify(t('Clipboard permission denied. Use report export.'),true);}});
 $('run-button').addEventListener('click',start);$('stop-button').addEventListener('click',()=>safeCall(()=>api.cancel(),'Stop could not be requested'));
 $('settings-button').addEventListener('click',()=>{$('settings-drawer').hidden=!$('settings-drawer').hidden;});$('close-settings').addEventListener('click',()=>{$('settings-drawer').hidden=true;});
 $('pref-theme').addEventListener('change',async e=>{
   const requested=e.target.value;
   applyTheme(requested);
   if(api&&!browserMode){
     const saved=await safeCall(()=>api.saveSettings({theme:requested}),'Appearance setting could not be saved');
     if(saved)prefs=saved;
     else applyTheme(prefs.theme||'system');
   }else prefs.theme=requested;
 });
 $('pref-language').addEventListener('change',async e=>{const code=e.target.value;await applyLanguage(code);await saveLanguage(code);});
 $('help-button').addEventListener('click',()=>$('help-dialog').showModal());$('help-close').addEventListener('click',()=>$('help-dialog').close());
 $('help-update').addEventListener('click',async()=>{if(!api?.checkAppUpdate)return;const r=await safeCall(()=>api.checkAppUpdate(),'Update check failed');if(!r)return;if(r.status==='available')showUpdate(r);else notify(r.status==='current'?t('MiPnP+ PRO {0} is up to date.',r.current):r.status==='not-configured'?t('Update checks are not configured for this build yet.'):t('Could not check for updates right now.'));});
 $('help-1132').addEventListener('click',()=>api&&safeCall(()=>api.openLink('error1132'),'Link could not be opened'));
 $('help-support').addEventListener('click',()=>api&&safeCall(()=>api.openLink('support'),'Link could not be opened'));
 for(const id of Object.keys(preferenceKeys))$(id).addEventListener('change',e=>savePreference(id,e.target.checked));
 $('open-pdf').addEventListener('click',()=>current&&safeCall(()=>api.openReport(current.run_id,'pdf')));
 $('export-json').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'json')));
 $('export-txt').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'txt')));
 $('export-ansi').addEventListener('click',()=>current&&safeCall(()=>api.export(current.run_id,'ansi')));
 $('copy-support').addEventListener('click',async()=>{if(!current)return;try{await navigator.clipboard.writeText(supportSummary(current));notify(t('Summary copied. Paste it into your Zoom Support request.'));}catch{notify(t('Clipboard permission denied. Use Export text log instead.'),true);}});
 $('speaker-yes').addEventListener('click',()=>{$('speaker-confirm').hidden=true;recordDevice('speaker','pass','Test tone heard.');notify(t('Speaker test saved.'));});
 $('speaker-no').addEventListener('click',()=>{$('speaker-confirm').hidden=true;recordDevice('speaker','fail','Test tone not heard.');notify(t('Speaker problem saved. Check output device and volume.'),true);});
 $('update-open').addEventListener('click',()=>safeCall(()=>api.openAppUpdate(),'Update page could not be opened'));$('update-dismiss').addEventListener('click',()=>{$('update-bar').hidden=true;});
 $('backups').addEventListener('click',e=>{const btn=e.target.closest('[data-restore]');if(btn)restore(btn.dataset.restore);});
 $('open-extension').addEventListener('click',()=>{if(browserMode||!api?.openExtensionFolder)return notify(t('The bundled extension is opened from the desktop app.'));safeCall(()=>api.openExtensionFolder(),'Extension folder could not be opened');});
 $('test-camera').addEventListener('click',camera);$('test-mic').addEventListener('click',microphone);$('test-speaker').addEventListener('click',speaker);window.addEventListener('beforeunload',stopMedia);
 const urlLang=new URLSearchParams(location.search).get('lang');
 if(!api){await applyLanguage(I18N.isSupported(urlLang)?urlLang:'en');$('os-name').textContent=t('Static preview');$('run-button').disabled=true;notify(t('Launch the desktop application to activate real diagnostics.'));populatePreferences();return;}
 if(browserMode){$('browser-notice').hidden=false;for(const id of ['test-camera','test-mic','test-speaker'])$(id).disabled=true;}
 api.onTask(addEvent);api.onCheck(onCheck);api.onStart(onStart);api.onComplete(onComplete);
 api.onToast(e=>notify(tr(e.title)+': '+tr(e.body),e.level==='error'));api.onManual(addManual);if(api.onAppUpdate)api.onAppUpdate(showUpdate);
 const data=await safeCall(()=>api.bootstrap(),'Could not access the diagnostic service');if(!data)return;
 prefs=data.settings||{};
 // Language: saved choice, or ask on first launch with the system language preselected.
 if(I18N.isSupported(prefs.language))await applyLanguage(prefs.language);
 else{const detected=I18N.detect(data.locales||navigator.languages);await applyLanguage(detected);const chosen=await askLanguage(detected);await saveLanguage(chosen);}
 showSystem(data.system,data.platform);if(data.appVersion)$('build-number').textContent='v'+data.appVersion;
 populatePreferences();if(data.currentRun?.finished_at)onComplete(data.currentRun);loadBackups();
 if(prefs.diagnosticsAtLaunch)start();
}
document.addEventListener('DOMContentLoaded',init);
})();
