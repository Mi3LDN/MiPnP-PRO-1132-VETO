'use strict';

// Platform workflow ledger. An inventory entry is not evidence that a command ran.
const steps = Object.freeze([
  {platform:'macOS',name:'OS 13+ and CPU check',implementation:'native diagnostic',policy:'supported'},
  {platform:'macOS',name:'Zoom installation and selected path',implementation:'native diagnostic',policy:'supported'},
  {platform:'macOS',name:'Close Zoom and capture helpers',implementation:'running state guard',policy:'consent-required'},
  {platform:'macOS',name:'VPN and active interface assessment',implementation:'native preflight',policy:'supported'},
  {platform:'macOS',name:'Network MAC identity replacement on macOS 13',implementation:'not offered for restriction circumvention',policy:'excluded'},
  {platform:'macOS',name:'macOS 14+ incompatible MAC replacement',implementation:'capability check',policy:'unsupported'},
  {platform:'macOS',name:'Recoverable backup of Zoom local data',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'Application Support/zoom.us reset',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'Caches/us.zoom.xos reset',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'Preferences/us.zoom.xos.plist reset',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'Saved Application State reset',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'Logs/zoom.us.log* reset',implementation:'native advanced-state snapshot',policy:'consent-required'},
  {platform:'macOS',name:'DNS resolver refresh',implementation:'native system operation',policy:'consent-required'},
  {platform:'macOS',name:'Zoom updater agents and launch service',implementation:'inventory only; avoid breaking future updates',policy:'limited'},
  {platform:'macOS',name:'Camera and microphone consent',implementation:'OS consent + local media tests',policy:'supported'},
  {platform:'macOS',name:'Platform sandbox-exec Zoom launch',implementation:'deprecated and not validated; standard launch available',policy:'excluded'},
  {platform:'macOS',name:'Diagnostics export and report',implementation:'native PDF/TXT/JSON audit',policy:'supported'},
  {platform:'Windows',name:'Windows 10/11 x64 and machine-wide Zoom',implementation:'native diagnostic',policy:'limited'},
  {platform:'Windows',name:'Admin and Secondary Logon service preflight',implementation:'admin preflight; Secondary Logon verification pending',policy:'limited'},
  {platform:'Windows',name:'Delete/recreate alternate helper user profile',implementation:'not offered as account restriction circumvention',policy:'excluded'},
  {platform:'Windows',name:'Windows helper credential protection with DPAPI',implementation:'not applicable without helper account',policy:'excluded'},
  {platform:'Windows',name:'Start Zoom from helper context',implementation:'not offered; standard Zoom launch available',policy:'excluded'},
  {platform:'Windows',name:'Desktop launcher and helper privacy settings',implementation:'native installer shortcut only',policy:'limited'},
  {platform:'Windows',name:'Zoom update, diagnostics and local report',implementation:'native update/diagnostics/report',policy:'supported'},
  {platform:'Browser',name:'Open Zoom tab and host check',implementation:'Chromium extension',policy:'supported'},
  {platform:'Browser',name:'Remove zoom.us/zoom.com cookies',implementation:'Chromium extension after user click',policy:'consent-required'},
  {platform:'Browser',name:'Clear active Zoom localStorage/sessionStorage',implementation:'Chromium extension after user click',policy:'consent-required'},
  {platform:'Browser',name:'Clear active Zoom Cache API / IndexedDB',implementation:'Chromium extension after user click',policy:'consent-required'},
  {platform:'Browser',name:'Firefox and Safari parity',implementation:'not shipped as installable extension',policy:'not-verified'},
]);
function summary() {return {total:steps.length,counts:steps.reduce((x,s)=>(x[s.policy]=(x[s.policy]||0)+1,x),{})};}
module.exports = {steps,summary};
