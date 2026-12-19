'use strict';
// Build-time font provisioning. No bundled font binaries in the source repository.
// Downloads only official JetBrains Mono v2.304, checks the archive's SHA-256,
// and copies regular/bold faces plus OFL into assets/fonts for packaging.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const SOURCE_URL = 'https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip';
const SHA256 = '6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf';
const OUT = path.resolve(__dirname, '../assets/fonts');
const REQUIRED = ['JetBrainsMono-Regular.ttf','JetBrainsMono-Bold.ttf','OFL-JetBrainsMono.txt'];
function get(url, hops = 0) {
  if(hops > 6) return Promise.reject(new Error('Font download redirected too often.'));
  return new Promise((resolve,reject)=>{
    if(!url.startsWith('https://')) return reject(new Error('Refusing insecure font URL.'));
    const req=https.get(url,{timeout:30000,headers:{'User-Agent':'MiPnP-PRO-build','Accept':'application/octet-stream'}},res=>{
      if([301,302,303,307,308].includes(res.statusCode) && res.headers.location){
        res.resume(); return resolve(get(new URL(res.headers.location,url).toString(),hops+1));
      }
      if(res.statusCode!==200){res.resume();return reject(new Error('Font download HTTP '+res.statusCode));}
      const chunks=[];let size=0;
      res.on('data',buf=>{size+=buf.length;if(size>16000000){req.destroy(new Error('Font archive too large.'));return;}chunks.push(buf);});
      res.on('end',()=>resolve(Buffer.concat(chunks)));
      res.on('error',reject);
    });
    req.on('timeout',()=>req.destroy(new Error('Font download timed out.')));
    req.on('error',reject);
  });
}
function run(cmd,args){
  const p=cp.spawnSync(cmd,args,{encoding:'buffer',maxBuffer:8*1024*1024,windowsHide:true});
  if(p.error||p.status!==0) throw new Error('Font extraction failed: '+(p.error?.message||String(p.stderr).slice(0,250)));
  return p.stdout;
}
async function main(){
  if(REQUIRED.every(f=>fs.existsSync(path.join(OUT,f)))){console.log('JetBrains Mono already provisioned.');return;}
  const buf=await get(SOURCE_URL);
  const hash=crypto.createHash('sha256').update(buf).digest('hex');
  if(hash!==SHA256)throw new Error('JetBrains Mono SHA-256 verification failed.');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mipnp-font-'));
  try{
    const zip=path.join(tmp,'font.zip');fs.writeFileSync(zip,buf);
    fs.mkdirSync(OUT,{recursive:true});
    if(process.platform==='win32'){
      const root=path.join(tmp,'extracted');
      fs.mkdirSync(root);
      // tar.exe is built into supported Windows versions and handles ZIP paths
      // more predictably than Expand-Archive on Windows runners.
      run('tar.exe',['-xf',zip,'-C',root]);
      const locate=(name,dir=root,depth=0)=>{
        if(depth>5)return null;
        for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
          const full=path.join(dir,entry.name);
          if(entry.isFile() && entry.name===name)return full;
          if(entry.isDirectory()){
            const found=locate(name,full,depth+1);
            if(found)return found;
          }
        }
        return null;
      };
      for(const [file,name] of [
        ['JetBrainsMono-Regular.ttf','JetBrainsMono-Regular.ttf'],
        ['JetBrainsMono-Bold.ttf','JetBrainsMono-Bold.ttf'],
        ['OFL-JetBrainsMono.txt','OFL.txt']]){
        const found=locate(name);
        if(!found)throw new Error('Verified archive did not contain '+name);
        fs.copyFileSync(found,path.join(OUT,file));
      }
    } else {
      for(const [file,source] of [
        ['JetBrainsMono-Regular.ttf','fonts/ttf/JetBrainsMono-Regular.ttf'],
        ['JetBrainsMono-Bold.ttf','fonts/ttf/JetBrainsMono-Bold.ttf'],
        ['OFL-JetBrainsMono.txt','OFL.txt']]){
        fs.writeFileSync(path.join(OUT,file),run('unzip',['-p',zip,source]));
      }
    }
    for(const file of REQUIRED) if(!fs.statSync(path.join(OUT,file)).size)throw new Error('Empty font '+file);
    console.log('Prepared JetBrains Mono regular/bold and OFL for native packaging.');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
