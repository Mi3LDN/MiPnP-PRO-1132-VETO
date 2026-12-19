'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, session, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { osSummary, detectZoom, OFFICIAL, supportGuidance, zoomRunning } = require('./core/diagnostics');
const { checkZoomUpdate, stageZoomInstaller, verifyInstaller } = require('./core/zoom-update');
const { preview, backupCache, restoreCache, flushDns } = require('./core/repairs');
const { deepPreview, backupDeepState, restoreDeepState } = require('./core/advanced');
const { networkPreflight, mediaPermissions, managedZoomPolicy } = require('./core/environment');
const { AutonomousEngine } = require('./core/engine');
const { Store } = require('./core/store');
const { meetingInProgress } = require('./core/zoom-control');
const { checkAppUpdate } = require('./core/app-update');
const { discoverSnapshots } = require('./core/recovery');
const i18n = require('./core/i18n');
const { summaryHtml } = require('./core/summary-html');
const { sanitized } = require('./core/report');
// One running copy only: two copies would each keep their own list of recovery snapshots and overwrite each other's state file.
// Preserve existing settings/backups while changing the visible app name.
const SETTINGS_HOME = path.join(app.getPath('appData'), 'MiPnP+ PRO - 1132 VETO');
app.setPath('userData', SETTINGS_HOME);
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();
else app.on('second-instance', () => { if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.focus(); } });
let window = null; let store = null; let engine = null; let pendingInstaller = null; let monitorTimer = null; let updateTimer = null; let updateBusy = false;
const APP_NAME = '1132 VETO by MiPnP+ PRO';
function push(name, payload) { if (window && !window.isDestroyed()) window.webContents.send('veto:' + name, payload); }
function toast(title, body, level = 'info') {
  push('toast', { title, body, level });
  if (level === 'error' && store?.get().notifications && Notification.isSupported()) {
    try { new Notification({ title: `${APP_NAME} · ${title}`, body }).show(); } catch {}
  }
}
function logManual(type, label, result = {}) {
  const at = new Date().toISOString(); store.record({ type, label, result });
  const folder = path.join(app.getPath('userData'), 'runs'); fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.appendFileSync(path.join(folder, 'manual-actions.jsonl'), JSON.stringify({ at, type, label, ...result }) + '\n', { mode: 0o600 });
  push('manual', { at, type, label, status: result.error ? 'failed' : 'passed' });
}
function buildWindow() {
  window = new BrowserWindow({
    title: APP_NAME, width: 1400, height: 920, minWidth: 900, minHeight: 660,
    backgroundColor: '#16181D', autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, 'assets', 'app-icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, devTools: process.argv.includes('--dev') }
  });
  window.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', e => e.preventDefault());
  window.webContents.on('will-attach-webview', e => e.preventDefault());
}
function systemLocales() { try { return app.getPreferredSystemLanguages(); } catch { return [app.getLocale()]; } }
// Translated summary PDF: Chromium prints an HTML copy of the same one-page layout, so every script is
// shaped correctly. The original English PDF is kept next to it as summary.en.pdf.
const localizing = new Map();
function reportLanguage() { const s = store.get(); return s.reportsInEnglish ? 'en' : (i18n.isSupported(s.language) ? s.language : 'en'); }
async function localizeReport(report) {
  const code = reportLanguage(); if (code === 'en' || !report?.run_id) return;
  const dir = engine.reports.folder(report.run_id), pdf = path.join(dir, 'summary.pdf');
  if (!fs.existsSync(pdf)) return;
  const L = i18n.translator(require(`./locales/${code}.js`));
  const page = path.join(dir, 'summary.print.html');
  fs.writeFileSync(page, summaryHtml(sanitized(report), L), { mode: 0o600 });
  const printer = new BrowserWindow({ show: false, width: 1056, height: 816, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  printer.webContents.on('will-navigate', e => e.preventDefault());
  try {
    await printer.loadFile(page);
    const data = await printer.webContents.printToPDF({ landscape: true, pageSize: 'Letter', printBackground: true, margins: { marginType: 'none' }, preferCSSPageSize: true });
    fs.copyFileSync(pdf, path.join(dir, 'summary.en.pdf'));
    fs.writeFileSync(pdf, data, { mode: 0o600 });
  } finally { printer.destroy(); fs.rmSync(page, { force: true }); }
}
function localizeOnce(report) {
  if (!report?.run_id) return Promise.resolve();
  if (!localizing.has(report.run_id)) localizing.set(report.run_id, localizeReport(report).catch(error => console.error('Translated report failed:', error.message)));
  return localizing.get(report.run_id);
}
function checkSender(event) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted IPC message.');
}
function handler(name, fn) { ipcMain.handle(name, async (event, ...args) => { checkSender(event); return fn(...args); }); }
async function confirmAction(action, details) {
  const response = await dialog.showMessageBox(window, {
    type: 'warning', buttons: ['Cancel', 'I authorise this repair'], defaultId: 0, cancelId: 0, noLink: true,
    title: `Authorise ${action}`, message: `Confirm the requested ${action} operation.`,
    detail: details, checkboxLabel: 'I understand that this action may change Zoom preferences or require recovery.', checkboxChecked: false
  });
  return response.response === 1 && response.checkboxChecked;
}
async function prepareUpdate(automatic = false, knownUpdate = null, { authorised = false } = {}) {
  if (updateBusy) throw new Error('Zoom updater is already working.');
  updateBusy = true;
  try {
    const policy = await managedZoomPolicy();
    if (policy.managed !== false) throw new Error(policy.checked === false
      ? "Couldn't confirm whether your organisation manages Zoom updates, so no installer was opened."
      : 'Zoom appears to be managed by your organisation. Its update policy must be respected.');
    const zoom = await detectZoom();
    if (!zoom.installed) throw new Error('Zoom is not installed. Use the official download link first.');
    const update = knownUpdate?.status === 'update-available' ? knownUpdate : await checkZoomUpdate(zoom);
    if (update.status !== 'update-available') return { status: update.status, message: update.detail || 'No verified update available.' };
    push('update', { status: 'downloading', version: update.latestVersion });
    const staged = await stageZoomInstaller(app.getPath('userData'), update);
    logManual('zoom-update', `Signature-verified official Zoom ${staged.version} installer staged`, { version: staged.version });
    if (await zoomRunning()) {
      pendingInstaller = { ...staged, authorised };
      toast('Zoom update safely deferred', 'The signed installer is ready. Zoom must be fully closed before an installer can open.');
      push('update', { status: 'deferred', version: staged.version });
      return { status: 'deferred', version: staged.version };
    }
    // Only start an installer after user has enabled automatic updates, or asked manually.
    // authorised = the user ticked "Zoom updates" in this run's start prompt; otherwise the saved default decides.
    if (automatic && !authorised && !store.get().automaticZoomUpdates) return { status: 'staged', version: staged.version };
    const error = await shell.openPath(staged.path);
    if (error) throw new Error(error);
    logManual('zoom-update', `Opened Zoom installer version ${staged.version}`, { version: staged.version });
    toast('Installer opened', 'Complete macOS/Windows authorisation if prompted, then run diagnostics again.', 'success');
    push('update', { status: 'opened', version: staged.version });
    return { status: 'opened', version: staged.version };
  } catch (error) { push('update', { status: 'failed', message: error.message }); if (automatic) toast('Zoom update needs attention', error.message, 'error'); throw error; }
  finally { updateBusy = false; }
}
function register() {
  handler('bootstrap', () => ({ locales: systemLocales(), appVersion: app.getVersion(), system: osSummary(), settings: store.get(), reports: engine.reports.list().slice(0, 25), currentRun: engine.getCurrent(), guidance: supportGuidance(), platform: process.platform }));
  handler('run:start', async consent => {
    // consent = the automations left ticked in the pre-run prompt. Only plain booleans are accepted.
    const keys = ['closeZoom', 'endMeeting', 'updates', 'cache', 'deep', 'launch'];
    if (!consent || typeof consent !== 'object' || Array.isArray(consent)) throw new Error('Choose the automations for this run first.');
    const clean = {}; for (const k of keys) clean[k] = consent[k] === true;
    // These choices apply to this run only. The defaults the prompt starts from are changed under Advanced controls.
    logManual('consent', 'Recovery started with selected automations', { selected: keys.filter(k => clean[k]) });
    const result = await engine.run({ consent: clean });
    await localizeOnce(result); return result;
  });
  handler('zoom:meeting', async () => ({ zoomRunning: await zoomRunning(), ...(await meetingInProgress()) }));
  handler('device:record', (device, status, detail) => {
    if (typeof detail !== 'string') throw new Error('Invalid device test.');
    const result = store.setDeviceTest(device, status, detail);
    logManual('device-test', `${device} test ${status === 'pass' ? 'passed' : 'failed'}`, {});
    return result;
  });
  handler('extension:open', async () => {
    // Bundled inside the DMG/EXE as resources/chromium-extension; from source it is browser-extension/chromium.
    const folder = app.isPackaged ? path.join(process.resourcesPath, 'chromium-extension') : path.join(__dirname, 'browser-extension', 'chromium');
    if (!fs.existsSync(path.join(folder, 'manifest.json'))) throw new Error('The extension folder is missing from this installation.');
    const error = await shell.openPath(folder); if (error) throw new Error(error);
    logManual('extension', 'Opened bundled Chromium extension folder'); return { folder: path.basename(folder) };
  });
  handler('app:update-check', () => checkAppUpdate());
  handler('app:update-open', async () => {
    const r = await checkAppUpdate();
    if (r.status !== 'available' || !/^https:\/\/github\.com\//.test(r.url)) throw new Error('No update to open.');
    return shell.openExternal(r.url);
  });
  handler('run:cancel', () => ({ accepted: engine.cancel() }));
  handler('run:current', () => engine.getCurrent());
  handler('run:list', () => engine.reports.list().slice(0, 50));
  handler('run:detail', id => engine.reports.get(id));
  handler('run:export', async (id, format) => {
    const source = engine.reports.exportFile(id, format);
    if (!fs.existsSync(source)) throw new Error('Report file is not available.');
    const result = await dialog.showSaveDialog(window, { title: `Export ${format.toUpperCase()} report`, defaultPath: `MiPnP-1132-VETO-${id.slice(0,8)}.${format}`, filters: [{ name: `${format.toUpperCase()} report`, extensions: [format] }] });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.copyFileSync(source, result.filePath); logManual('export', `Saved ${format.toUpperCase()} diagnostic report`, { report: id });
    return { cancelled: false };
  });
  handler('run:open', async (id, format) => {
    const source = engine.reports.exportFile(id, format);
    if (!fs.existsSync(source)) throw new Error('Report file is not available.');
    const error = await shell.openPath(source); if (error) throw new Error(error); return true;
  });
  handler('store:read', () => store.get());
  handler('store:update', values => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Invalid settings.');
    const result = store.patch(values);
    if (!result.automaticZoomUpdates) pendingInstaller = null;
    logManual('preferences', 'Updated autonomous workflow permissions', {changed: Object.keys(values).filter(k => k in result)});
    push('settings', result); return result;
  });
  handler('repair:preview', action => action === 'deep' ? deepPreview() : preview(action));
  handler('repair:apply', async action => {
    if (!['cache', 'dns', 'deep'].includes(action)) throw new Error('Unsupported repair.');
    const requested = action === 'deep' ? deepPreview() : preview(action);
    if (!(await confirmAction(requested.title, requested.detail + (requested.targets?.length ? `\n\nTargets: ${requested.targets.join(', ')}` : '')))) return { cancelled: true };
    // Same lock as recovery runs and restores: never move Zoom files while another operation is moving them.
    return engine.lock.run('A repair', async () => {
      if (await zoomRunning()) throw new Error('Zoom may be in an active meeting. Fully quit Zoom before using repairs.');
      const result = action === 'deep' ? await backupDeepState(app.getPath('userData')) : action === 'cache' ? await backupCache(app.getPath('userData')) : await flushDns();
      let warning = null;
      if (action !== 'dns') {
        // The snapshot is already safe on disk (its manifest); if the list can't be saved it is picked up at next start.
        try { store.addBackup(result); }
        catch (error) { warning = `The recovery snapshot is safe on disk but could not be added to the list (${error.message}). It will be listed the next time the app starts.`; }
      }
      logManual('repair', `${action.toUpperCase()} repair completed`, { backup_id: result.id || null, warning });
      toast(warning ? 'Repair completed with a warning' : 'Repair completed', warning || 'The action completed. Where applicable, recovery data has been retained.', warning ? 'error' : 'success');
      return { ok: true, result, warning };
    });
  });
  handler('repair:restore', async id => {
    if (typeof id !== 'string') throw new Error('Invalid recovery ID.');
    const backup = store.get().backups.find(x => x.id === id);
    if (!backup) throw new Error('Recovery snapshot not found.');
    if (!(await confirmAction('Restore previous snapshot', 'Zoom must be closed. Existing files will never be overwritten.'))) return { cancelled: true };
    return engine.lock.run('A restore', async () => {
      const result = backup.type === 'deep' ? await restoreDeepState(backup, app.getPath('userData')) : await restoreCache(backup, app.getPath('userData'));
      store.removeBackup(id); logManual('restore', `Restored ${result.restored.length} Zoom item(s)`, { backup_id: id });
      return { ok: true, restored: result.restored.length };
    });
  });
  handler('zoom:update', () => prepareUpdate(false));
  handler('zoom:launch', async () => {
    const zoom = await detectZoom(); if (!zoom.installed) throw new Error('Zoom not detected.');
    const error = await shell.openPath(zoom.path); if (error) throw new Error(error);
    logManual('launch', 'Opened Zoom Workplace'); return true;
  });
  handler('open:link', key => {
    const map = { zoom: OFFICIAL.zoom, error1132: OFFICIAL.error1132, support: OFFICIAL.support, status: OFFICIAL.status,
      mic: process.platform === 'darwin' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone' : 'ms-settings:privacy-microphone',
      camera: process.platform === 'darwin' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera' : 'ms-settings:privacy-webcam',
      focus: process.platform === 'darwin' ? 'x-apple.systempreferences:com.apple.Focus' : 'ms-settings:quiethours' };
    if (!Object.prototype.hasOwnProperty.call(map, key)) throw new Error('Link not allowed.');
    return shell.openExternal(map[key]);
  });
}
app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  app.setAppUserModelId('app.mipnp.pro.1132veto');
  store = new Store(app.getPath('userData'));
  // List any snapshot left on disk by an interrupted run or a failed save, so it can still be restored.
  try { const added = store.syncSnapshots(discoverSnapshots(app.getPath('userData'))); if (added) logManual('recovery', `Found ${added} recovery snapshot(s) from an interrupted operation`); }
  catch (error) { console.error('Could not scan recovery snapshots:', error); }
  engine = new AutonomousEngine(app.getPath('userData'), store, {
    networkPreflight, mediaPermissions, prepareZoomUpdate: update => prepareUpdate(true, update, { authorised: true }),
    authorizeDeepReset: info => confirmAction(info.title, info.detail + '\n\nAffected files: ' + info.targets.join(', ')),
    launchZoom: async zoom => {
      if (await zoomRunning()) return {status:'skipped',detail:'Zoom already running.'};
      const error = await shell.openPath(zoom.path);
      if (error) throw Error(error);
      return {status:'passed',detail:'Signed/installed Zoom launch requested; sign-in outcome not independently verified.'};
    }
  });
  engine.on('event', event => push('task', event));
  engine.on('check', check => push('check', check));
  engine.on('start', info => push('start', info));
  engine.on('complete', report => { localizeOnce(report).then(() => push('complete', report)); });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(Boolean(window && wc === window.webContents && permission === 'media')));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => Boolean(window && wc === window.webContents && permission === 'media'));
  register(); buildWindow();
  updateTimer = setInterval(async () => {
    if (pendingInstaller && !await zoomRunning() && (pendingInstaller.authorised || store.get().automaticZoomUpdates)) {
      const ready = pendingInstaller; pendingInstaller = null;
      let error;
      try { await verifyInstaller(ready.path); error = await shell.openPath(ready.path); }
      catch (e) { error = `Signature re-verification failed: ${e.message}`; }
      if (error) toast('Zoom installer could not open', error, 'error');
      else { logManual('zoom-update', `Opened staged Zoom ${ready.version} installer after Zoom exited`); toast('Zoom update ready', 'Finish the official installer process.', 'success'); }
    }
  }, 20000);
  // Quietly check for a newer MiPnP+ PRO release shortly after launch (only if a GitHub repo is configured).
  setTimeout(async () => { const r = await checkAppUpdate(); if (r.status === 'available') { push('app-update', r); toast('MiPnP+ PRO update available', `Version ${r.latest} is ready to download.`, 'success'); } }, 15000);
  monitorTimer = setInterval(async () => {
    if (store.get().backgroundMonitoring && !engine.active && window && !window.isDestroyed()) {
      engine.run({ unattended: true }).catch(error => toast('Background scan could not finish', error.message, 'error'));
    }
  }, 15 * 60 * 1000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) buildWindow(); });
}).catch(error => { console.error('Startup failed:', error); app.quit(); });
app.on('before-quit', () => { if (monitorTimer) clearInterval(monitorTimer); if (updateTimer) clearInterval(updateTimer); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
