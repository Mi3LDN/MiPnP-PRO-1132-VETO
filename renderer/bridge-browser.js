'use strict';
// Browser-mode bridge; Electron's secure preload API takes precedence.
(() => {
  if (window.veto) return;
  const token = new URLSearchParams(location.search).get('t');
  if (!token || location.hostname !== '127.0.0.1') return;
  const callbacks = new Map();
  const transport = async (action, params = {}) => {
    const response = await fetch(`/api/${action}?t=${encodeURIComponent(token)}`,{
      method:'POST',headers:{'Content-Type':'application/json','X-Veto-Token':token},
      body:JSON.stringify(params),cache:'no-store'
    });
    const data = await response.json();
    if(!response.ok || !data.ok)throw Error(data.error || 'Local API request failed.');
    return data.result;
  };
  const stream=new EventSource(`/events?t=${encodeURIComponent(token)}`);
  const ready = new Promise(resolve=>{stream.onopen=()=>resolve(true);setTimeout(()=>resolve(false),1200);});
  for(const event of ['task','check','start','complete','toast','update','manual']){
    stream.addEventListener(event,message=>{
      try { const data=JSON.parse(message.data);for(const cb of callbacks.get(event)||[])cb(data); }
      catch(error){console.error('Invalid local event',error);}
    });
  }
  const on=(event,cb)=>{const set=callbacks.get(event)||new Set();set.add(cb);callbacks.set(event,set);return()=>set.delete(cb);};
  const report=(id,format,dl)=>{
    if (!/^[a-f0-9-]{36}$/i.test(id) || !['pdf','json','txt','ansi'].includes(format))throw Error('Invalid report request.');
    const url=`/api/report?t=${encodeURIComponent(token)}&id=${encodeURIComponent(id)}&format=${format}&dl=${dl?'yes':'no'}`;
    if(dl){ const a=document.createElement('a');a.href=url;a.download='';document.body.append(a);a.click();a.remove(); }
    else window.open(url,'_blank','noopener,noreferrer');
    return Promise.resolve(true);
  };
  window.veto=Object.freeze({transport:'web',
    bootstrap:async()=>{await ready;return transport('bootstrap')},start:()=>transport('run:start'),meetingStatus:()=>transport('zoom:meeting'),checkAppUpdate:()=>transport('app:update-check'),onAppUpdate:()=>()=>{},cancel:()=>transport('run:cancel'),current:()=>transport('run:current'),list:()=>transport('run:list'),
    detail:id=>transport('run:detail',{id}),export:(id,format)=>report(id,format,true),openReport:(id,format)=>report(id,format,false),
    preview:action=>transport('repair:preview',{action}),repair:()=>Promise.reject(Error('Desktop application required for repairs.')),restore:()=>Promise.reject(Error('Desktop application required for recovery.')),
    settings:()=>transport('store:read'),saveSettings:values=>transport('store:update',{values}),zoomUpdate:()=>transport('zoom:update'),openZoom:()=>transport('zoom:launch'),
    openLink:key=>transport('open:link',{key}),
    onTask:cb=>on('task',cb),onCheck:cb=>on('check',cb),onStart:cb=>on('start',cb),onComplete:cb=>on('complete',cb),
    onToast:cb=>on('toast',cb),onUpdate:cb=>on('update',cb),onManual:cb=>on('manual',cb)
  });
})();
