'use strict';
let tab = null;
const button = document.getElementById('fix');
const status = document.getElementById('status');
const output = document.getElementById('console');
function log(text) { output.textContent += `\n${new Date().toLocaleTimeString()} | ${text}`; output.scrollTop = output.scrollHeight; }
function allowed(hostname) { return /^(?:[a-z0-9-]+\.)*zoom\.(?:us|com)$/i.test(hostname); }
(async()=>{
  try {
    const [active] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!active || !/^https:$/i.test(new URL(active.url).protocol) || !allowed(new URL(active.url).hostname)) {
      status.textContent='NOT ZOOM - Open an HTTPS Zoom tab to enable cleanup.';
      log('No supported active Zoom origin; no action available.'); return;
    }
    tab = active;
    status.textContent='ZOOM DETECTED - Ready to reset site data with your permission.';
    button.disabled = false;
  } catch(error){status.textContent='Unable to access active tab.';log(String(error.message||error));}
})();
async function eraseZoomCookies() {
  let removed=0, failed=0;
  const seen = new Set();
  for (const domain of ['zoom.us','zoom.com']) {
    const found = await chrome.cookies.getAll({domain});
    for (const cookie of found) {
      const key=[cookie.storeId,cookie.domain,cookie.name,cookie.path].join('|');
      if (seen.has(key)) continue; seen.add(key);
      const host=cookie.domain.replace(/^\./,'');
      if(!allowed(host)) continue;
      const result = await chrome.cookies.remove({
        // An https URL removes Secure and non-Secure cookies alike, and matches the https-only host permissions.
        url:`https://${host}${cookie.path||'/'}`,
        name:cookie.name,
        storeId:cookie.storeId
      });
      if(result)removed++; else failed++;
    }
  }
  return {removed,failed};
}
async function purgeActiveOrigin() {
  if(!/^(?:[a-z0-9-]+\.)*zoom\.(?:us|com)$/i.test(location.hostname))
    return {error:'Active page origin no longer Zoom; no page storage modified.'};
  const results={localStorage:false,sessionStorage:false,caches:0,databases:0,errors:[]};
  try{localStorage.clear();results.localStorage=true;}catch(e){results.errors.push('localStorage: '+e.message);}
  try{sessionStorage.clear();results.sessionStorage=true;}catch(e){results.errors.push('sessionStorage: '+e.message);}
  try{if('caches' in self){for(const k of await caches.keys())if(await caches.delete(k))results.caches++;}}catch(e){results.errors.push('Cache API: '+e.message);}
  try{
    if(indexedDB.databases){for(const db of await indexedDB.databases()){
      if(!db.name)continue;
      const done=await new Promise(resolve=>{
        const req=indexedDB.deleteDatabase(db.name);
        const timer=setTimeout(()=>resolve(false),2000);
        req.onsuccess=()=>{clearTimeout(timer);resolve(true);};
        req.onerror=req.onblocked=()=>{clearTimeout(timer);resolve(false);};
      });
      if(done)results.databases++;else results.errors.push('IndexedDB deletion blocked for one database');
    }}else results.errors.push('Browser does not support IndexedDB database enumeration.');
  }catch(e){results.errors.push('IndexedDB: '+e.message);}
  return results;
}
button.addEventListener('click',async()=>{
  if(!tab||button.disabled)return;
  button.disabled=true;output.textContent='';
  log('User authorised Zoom-only site cleanup.');
  try{
    const active = await chrome.tabs.get(tab.id);
    if (!active || new URL(active.url).protocol!=='https:' || !allowed(new URL(active.url).hostname))throw new Error('Zoom tab changed; nothing was modified.');
    const injected = await chrome.scripting.executeScript({target:{tabId:tab.id},world:'ISOLATED',func:purgeActiveOrigin});
    const page = injected?.[0]?.result;
    if(!page || page.error)throw new Error(page?.error||'Active-origin cleanup failed.');
    log(`PASS | localStorage: ${page.localStorage}; sessionStorage: ${page.sessionStorage}`);
    log(`PASS | Cache API entries: ${page.caches}; IndexedDB databases: ${page.databases}`);
    for(const message of page.errors)log(`WARN | ${message}`);
    const cookies=await eraseZoomCookies();
    log(`PASS | Zoom cookies removed: ${cookies.removed}.`);
    if(cookies.failed)log(`WARN | ${cookies.failed} cookie removals unconfirmed.`);
    status.textContent=(page.errors.length||cookies.failed)?'PARTIAL - Review console':'COMPLETE - Zoom site data reset';
    log('Sign in to Zoom again. Existing account restrictions are unchanged.');
  }catch(error){status.textContent='FAILED - Cleanup incomplete';log('ERROR | '+String(error.message||error));}
});
