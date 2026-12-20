'use strict';
// Dependency-free, local-only operator console. No npm/Electron required.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const { osSummary, OFFICIAL, supportGuidance } = require('./core/diagnostics');
const { networkPreflight, mediaPermissions } = require('./core/environment');
const { preview } = require('./core/repairs');
const { deepPreview } = require('./core/advanced');
const { AutonomousEngine } = require('./core/engine');
const { Store } = require('./core/store');
const { sanitized } = require('./core/report');
const secret = crypto.randomBytes(32).toString('hex');
const tokenOk = t => typeof t === 'string' && t.length === secret.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(secret));
// VETO_DATA_DIR overrides the data folder (used by the tests, so they never touch real reports).
const basedir = process.env.VETO_DATA_DIR ? path.resolve(process.env.VETO_DATA_DIR) : process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData','Local'), 'MiPnP-PRO-1132-VETO')
  : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'MiPnP-PRO-1132-VETO')
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'MiPnP-PRO-1132-VETO');
fs.mkdirSync(basedir, {recursive:true, mode:0o700});
const store = new Store(basedir);
const clients = new Set();
const MAX_BODY = 16384;
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.ttf':'font/ttf' };
function emit(type, data) { const event = `event: ${type}\ndata: ${JSON.stringify(sanitized(data))}\n\n`; for(const res of clients) {try{res.write(event);}catch{clients.delete(res);}} }
function audit(type, label, detail = '') { store.record({ type, label, detail }); emit('manual', { at:new Date().toISOString(),type,label,status:'passed' }); }
function openLocalFile(target) {
  if (process.platform === 'darwin') return exec('/usr/bin/open', [target], {timeout:10000});
  if (process.platform === 'win32') return exec('explorer.exe', [target], {windowsHide:true,timeout:10000});
  return exec('xdg-open', [target], {timeout:10000});
}
// Website/local-browser mode is explicitly read-only. It cannot authorise native repairs.
// Privileged actions and OS prompts require the signed desktop application.
const browserStore = {
  get: () => ({...store.get(), automaticZoomUpdates:false, automaticSafeMaintenance:false,
    maintenanceConsent:false, advancedResetEnabled:false, startZoomAfterCare:false, closeZoomFirst:false}),
  record: (...args) => store.record(...args), addBackup: () => {throw Error('Native app required.');}
};
const engine = new AutonomousEngine(basedir, browserStore, { networkPreflight, mediaPermissions });
engine.on('event', x=>emit('task',x));engine.on('check',x=>emit('check',x));engine.on('start',x=>emit('start',x));engine.on('complete',x=>emit('complete',x));
function respond(res,status,data) {res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function readJson(req) {return new Promise((resolve,reject)=>{let data='';req.on('data',x=>{data+=x;if(data.length>MAX_BODY){req.destroy();reject(Error('Request exceeded size limit.'));}});req.on('end',()=>{try{resolve(data?JSON.parse(data):{});}catch{reject(Error('Invalid JSON.'));}});req.on('error',reject);});}
const SAFE_ID=/^[a-f0-9]{8}-[a-f0-9-]{27,36}$/i;
const FILES = {'pdf':'summary.pdf','txt':'summary.txt','json':'report.json','ansi':'summary.ansi'};
async function dispatch(op,arg) {
  switch(op) {
    case 'bootstrap':return {appVersion:require('./package.json').version,system:osSummary(),settings:browserStore.get(),reports:engine.reports.list().slice(0,25),currentRun:engine.getCurrent(),guidance:supportGuidance(),platform:process.platform};
    case 'run:start':return engine.run();
    case 'run:cancel':return {accepted:engine.cancel()};
    case 'run:current':return engine.getCurrent();
    case 'run:list':return engine.reports.list().slice(0,50);
    case 'run:detail':return engine.reports.get(arg.id);
    case 'store:read':return browserStore.get();
    case 'store:update':{ const permitted = {}; if (typeof arg.values?.reduceMotion === 'boolean') permitted.reduceMotion=arg.values.reduceMotion; store.patch(permitted); return browserStore.get(); }
    case 'repair:preview':return arg.action==='deep'?deepPreview():preview(arg.action);
    case 'repair:apply':throw Error('System repairs require the desktop application and native OS authorisation.');
    case 'repair:restore':throw Error('Recovery restoration requires the desktop application.');
    case 'zoom:update':throw Error('Zoom installation and updates require the desktop application.');
    case 'zoom:launch':throw Error('Zoom launch requires the desktop application.');
    case 'open:link': {
      const options={zoom:OFFICIAL.zoom,error1132:OFFICIAL.error1132,status:OFFICIAL.status,support:OFFICIAL.support,
        mic:process.platform==='darwin'?'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone':'ms-settings:privacy-microphone',
        camera:process.platform==='darwin'?'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera':'ms-settings:privacy-webcam',
        focus:process.platform==='darwin'?'x-apple.systempreferences:com.apple.Focus':'ms-settings:quiethours'};
      if(!Object.hasOwn(options,arg.key))throw Error('Link not permitted.');
      await openLocalFile(options[arg.key]);return true;
    }
    case 'support:links':return OFFICIAL;
    case 'zoom:meeting':return {zoomRunning:false,inMeeting:false,checked:false,evidence:[]};
    case 'device:record':throw Error('Device test results are saved by the desktop application.');
    case 'app:update-check':return require('./core/app-update').checkAppUpdate();
    default:throw Error('Unsupported operation.');
  }
}
let port=0;
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  try {
    const host=req.headers.host||'';
    if(host !== `127.0.0.1:${port}`) return respond(res,403,{error:'Non-local host rejected.'});
    const url=new URL(req.url,'http://127.0.0.1:'+port);
    const token=url.searchParams.get('t') || req.headers['x-veto-token'];
    const origin=req.headers.origin;
    if(origin && origin!==`http://127.0.0.1:${port}`) return respond(res,403,{error:'Cross-origin request rejected.'});
    if (url.pathname.startsWith('/api/') || url.pathname === '/events') {
      if(!tokenOk(token)) return respond(res,403,{error:'Unauthorised local session.'});
      if (url.pathname === '/events') {
        if(req.method!=='GET') return respond(res,405,{error:'Method not allowed.'});
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
        clients.add(res);res.write('retry: 3000\n\n');req.on('close',()=>clients.delete(res));return;
      }
      if (url.pathname==='/api/report') {
        if(req.method!=='GET')return respond(res,405,{error:'Method not allowed.'});
        const id=url.searchParams.get('id');const format=url.searchParams.get('format');
        if(!SAFE_ID.test(id||'') || !Object.hasOwn(FILES, format))throw Error('Invalid report selection.');
        const file=engine.reports.exportFile(id,format);
        const name=`MiPnP-VETO-${id.slice(0,8)}.${format}`;
        res.writeHead(200,{'Content-Type':format==='pdf'?'application/pdf':format==='json'?'application/json; charset=utf-8':'text/plain; charset=utf-8','Content-Disposition':`${url.searchParams.get('dl')==='yes'?'attachment':'inline'}; filename="${name}"`,'Cache-Control':'no-store'});
        fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);return;
      }
      if(req.method!=='POST')return respond(res,405,{error:'Method not allowed.'});
      if(!String(req.headers['content-type']||'').startsWith('application/json'))return respond(res,415,{error:'JSON required.'});
      const data=await readJson(req);
      const result=await dispatch(url.pathname.slice('/api/'.length),data);
      return respond(res,200,{ok:true,result:sanitized(result)});
    }
    if (req.method!=='GET')return respond(res,405,{error:'Method not allowed.'});
    const relative=url.pathname==='/'?'renderer/index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const target=path.resolve(ROOT,relative);
    if(!target.startsWith(ROOT+path.sep))return respond(res,403,{error:'Invalid path.'});
    const extension=path.extname(target).toLowerCase();
    if(!MIME[extension] || !fs.existsSync(target) || !fs.statSync(target).isFile())return respond(res,404,{error:'Not found.'});
    res.writeHead(200,{'Content-Type':MIME[extension],'Cache-Control':'no-store'});
    fs.createReadStream(target).pipe(res);
  }catch(error) {
    if(!res.headersSent)respond(res,400,{error:error.message});else res.destroy();
  }
});
server.listen(0,'127.0.0.1',async()=>{
  port=server.address().port;
  const url=`http://127.0.0.1:${port}/renderer/index.html?t=${secret}`;
  console.log('\nMiPnP+ PRO — 1132 VETO v'+require('./package.json').version);
  console.log('Local-only session bound to loopback. No internet-facing listener or telemetry.');
  console.log('Opening read-only diagnostic monitor in your default browser.');
  if (process.env.VETO_NO_BROWSER === '1') console.log('LOCAL_URL='+url);
  else { try { await openLocalFile(url); } catch { console.log('Open this local address in your browser:',url); } }
});
setInterval(async()=>{
  try {
    if (store.get().backgroundMonitoring && !engine.active && clients.size) await engine.run({ unattended: true });
  } catch(e) { emit('toast',{title:'Background scan deferred',body:e.message,level:'error'}); }
},15*60*1000);
process.on('SIGINT',()=>server.close(()=>process.exit(0)));
module.exports={ server, dispatch, store, engine };
