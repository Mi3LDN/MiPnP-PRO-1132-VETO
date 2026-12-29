'use strict';
const { fitWindow, watchDisplays } = require('./core/display-fit');
const { screen, nativeTheme, app, BrowserWindow, ipcMain, dialog, shell, session, Notification, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { osSummary, detectZoom, supportGuidance, zoomRunning } = require('./core/diagnostics');
const { resolveAllowedLink } = require('./core/links');
const { DESKTOP_SETTINGS_DIR_NAME } = require('./core/paths');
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
const { sanitized, pruneManualLog } = require('./core/report');

// Preserve existing settings/backups while changing the visible app name.
const SETTINGS_HOME = path.join(app.getPath('appData'), DESKTOP_SETTINGS_DIR_NAME);
// Opt-in recovery for legacy GPU drivers. Keep Chromium's GPU blocklist enabled.
if (process.argv.includes('--software-rendering')) app.disableHardwareAcceleration();
app.setPath('userData', SETTINGS_HOME);
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();
else app.on('second-instance', () => {
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
});

let window = null;
let tray = null;
let isQuitting = false;
let store = null;
let engine = null;
let pendingInstaller = null;
let monitorTimer = null;
let updateTimer = null;
let updateBusy = false;

const APP_NAME = 'MiPnP+ PRO 1132 VETO';

function push(name, payload) {
  if (window && !window.isDestroyed()) window.webContents.send('veto:' + name, payload);
}

function toast(title, body, level = 'info') {
  push('toast', { title, body, level });
  if (level === 'error' && store?.get().notifications && Notification.isSupported()) {
    try { new Notification({ title: `${APP_NAME} · ${title}`, body }).show(); } catch {}
  }
}

function logManual(type, label, result = {}) {
  const at = new Date().toISOString();
  store.record({ type, label, result });
  const folder = path.join(app.getPath('userData'), 'runs');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, 'manual-actions.jsonl');
  fs.appendFileSync(file, JSON.stringify({ at, type, label, ...result }) + '\n', { mode: 0o600 });
  try { pruneManualLog(file, store.get().logRetentionDays || 30); } catch {}
  push('manual', { at, type, label, status: result.error ? 'failed' : 'passed' });
}

function updateTrayMenu(lastOutcome = 'Standby') {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: `${APP_NAME} — ${lastOutcome}`, enabled: false },
    { type: 'separator' },
    { label: 'Open Control Centre', click: () => { if (!window || window.isDestroyed()) buildWindow(); else { window.show(); window.focus(); } } },
    {
      label: 'Run Quick Preflight (Read-Only)',
      click: () => {
        if (!engine?.active) {
          engine.run({ profile: 'quick' }).catch(err => toast('Quick preflight failed', err.message, 'error'));
        }
      }
    },
    { type: 'separator' },
    { label: 'Quit 1132 VETO', click: () => { isQuitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
}

function setupTray() {
  if (tray) return;
  try {
    const iconPath = path.join(__dirname, 'assets', 'icons', '32x32.png');
    const fallbackPath = path.join(__dirname, 'assets', 'app-icon.png');
    const img = nativeImage.createFromPath(fs.existsSync(iconPath) ? iconPath : fallbackPath).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip(APP_NAME);
    tray.on('click', () => {
      if (!window || window.isDestroyed()) buildWindow();
      else if (window.isVisible()) window.focus();
      else window.show();
    });
    updateTrayMenu('Ready');
  } catch { /* Tray optional on headless/unsupported desktops */ }
}

function buildWindow() {
  const savedBounds = store?.get().windowBounds;
  const anchorPoint = savedBounds
    ? { x: savedBounds.x + Math.round(savedBounds.width / 2), y: savedBounds.y + Math.round(savedBounds.height / 2) }
    : screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(anchorPoint).workArea;
  const fallback = fitWindow(area);
  const initialBounds = savedBounds && savedBounds.width <= area.width && savedBounds.height <= area.height
    ? {
      width: Math.max(Math.min(900, area.width), savedBounds.width),
      height: Math.max(Math.min(660, area.height), savedBounds.height),
      x: Math.max(area.x, Math.min(savedBounds.x, area.x + area.width - savedBounds.width)),
      y: Math.max(area.y, Math.min(savedBounds.y, area.y + area.height - savedBounds.height))
    }
    : fallback;
  window = new BrowserWindow({
    title: APP_NAME,
    ...initialBounds,
    minWidth: Math.min(900, area.width),
    minHeight: Math.min(660, area.height),
    backgroundColor: '#16181D',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, 'assets', 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: process.argv.includes('--dev')
    }
  });
  watchDisplays(window, screen);
  let boundsTimer = null;
  const persistBounds = () => {
    if (!window || window.isDestroyed() || window.isMinimized() || window.isMaximized() || !store) return;
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      if (!window || window.isDestroyed() || !store) return;
      try { store.patch({ windowBounds: window.getBounds() }); } catch {}
    }, 400);
  };
  window.on('resize', persistBounds);
  window.on('move', persistBounds);
  window.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  window.once('ready-to-show', () => window.show());
  window.on('close', event => {
    if (boundsTimer) clearTimeout(boundsTimer);
    if (!isQuitting && store?.get().minimizeToTray && tray) {
      event.preventDefault();
      window.hide();
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', e => e.preventDefault());
  window.webContents.on('will-attach-webview', e => e.preventDefault());
}

function systemLocales() {
  try { return app.getPreferredSystemLanguages(); } catch { return [app.getLocale()]; }
}

// Desktop reports share a single themed print layout. The dependency-free PDF
// remains available if Chromium fails, or as summary.en.pdf for translations.
const localizing = new Map();
function reportLanguage() {
  const s = store.get();
  return s.reportsInEnglish ? 'en' : (i18n.isSupported(s.language) ? s.language : 'en');
}

async function localizeReport(report) {
  const code = reportLanguage();
  if (!report?.run_id) return;
  const dir = engine.reports.folder(report.run_id);
  const pdf = path.join(dir, 'summary.pdf');
  if (!fs.existsSync(pdf)) return;
  const L = i18n.translator(code === 'en' ? null : require(`./locales/${code}.js`));
  const preference = store.get().theme;
  const theme = preference === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : preference;
  const page = path.join(dir, 'summary.print.html');
  fs.writeFileSync(page, summaryHtml(sanitized(report), L, { theme }), { mode: 0o600 });
  const printer = new BrowserWindow({
    show: false,
    width: 1056,
    height: 816,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  printer.webContents.on('will-navigate', e => e.preventDefault());
  let timer;
  const temp = pdf + '.tmp';
  try {
    const print = printer.loadFile(page).then(() => printer.webContents.printToPDF({
      landscape: true,
      pageSize: 'Letter',
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      preferCSSPageSize: true
    }));
    const data = await Promise.race([print, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF rendering timed out')), 15000);
    })]);
    if (code !== 'en') fs.copyFileSync(pdf, path.join(dir, 'summary.en.pdf'));
    fs.writeFileSync(temp, data, { mode: 0o600 });
    fs.renameSync(temp, pdf);
  } finally {
    clearTimeout(timer);
    if (!printer.isDestroyed()) printer.destroy();
    fs.rmSync(temp, { force: true });
    fs.rmSync(page, { force: true });
  }
}

function localizeOnce(report) {
  if (!report?.run_id) return Promise.resolve();
  if (!localizing.has(report.run_id)) {
    const job = localizeReport(report)
      .catch(error => console.error('Translated report failed:', error.message))
      .finally(() => { localizing.delete(report.run_id); });
    localizing.set(report.run_id, job);
  }
  return localizing.get(report.run_id);
}

function checkSender(event) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
    throw new Error('Untrusted IPC message.');
  }
}

function handler(name, fn) {
  ipcMain.handle(name, async (event, ...args) => { checkSender(event); return fn(...args); });
}

async function confirmAction(action, details) {
  const response = await dialog.showMessageBox(window, {
    type: 'warning',
    buttons: ['Cancel', 'I authorise this repair'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: `Authorise ${action}`,
    message: `Confirm the requested ${action} operation.`,
    detail: details,
    checkboxLabel: 'I understand that this action may change Zoom preferences or require recovery.',
    checkboxChecked: false
  });
  return response.response === 1 && response.checkboxChecked;
}

async function prepareUpdate(automatic = false, knownUpdate = null, { authorised = false } = {}) {
  if (updateBusy) throw new Error('Zoom updater is already working.');
  updateBusy = true;
  try {
    const policy = await managedZoomPolicy();
    if (policy.managed !== false) {
      throw new Error(policy.checked === false
        ? "Couldn't confirm whether your organisation manages Zoom updates, so no installer was opened."
        : 'Zoom appears to be managed by your organisation. Its update policy must be respected.');
    }
    const zoom = await detectZoom();
    if (!zoom.installed) throw new Error('Zoom is not installed. Use the official download link first.');
    const update = knownUpdate?.status === 'update-available' ? knownUpdate : await checkZoomUpdate(zoom);
    if (update.status !== 'update-available') return { status: update.status, message: update.detail || 'No verified update available.' };
    push('update', { status: 'downloading', version: update.latestVersion, pct: 0, received: 0, total: null });
    const staged = await stageZoomInstaller(app.getPath('userData'), update, {
      onProgress: progress => push('update', { status: 'downloading', version: update.latestVersion, ...progress })
    });
    logManual('zoom-update', `Signature-verified official Zoom ${staged.version} installer staged`, { version: staged.version });
    if (await zoomRunning()) {
      pendingInstaller = { ...staged, authorised };
      toast('Zoom update safely deferred', 'The signed installer is ready. Zoom must be fully closed before an installer can open.');
      push('update', { status: 'deferred', version: staged.version });
      return { status: 'deferred', version: staged.version };
    }
    if (automatic && !authorised && !store.get().automaticZoomUpdates) return { status: 'staged', version: staged.version };
    const error = await shell.openPath(staged.path);
    if (error) throw new Error(error);
    logManual('zoom-update', `Opened Zoom installer version ${staged.version}`, { version: staged.version });
    toast('Installer opened', 'Complete macOS/Windows authorisation if prompted, then run diagnostics again.', 'success');
    push('update', { status: 'opened', version: staged.version });
    return { status: 'opened', version: staged.version };
  } catch (error) {
    push('update', { status: 'failed', message: error.message });
    if (automatic) toast('Zoom update needs attention', error.message, 'error');
    throw error;
  } finally {
    updateBusy = false;
  }
}

function register() {
  handler('bootstrap', () => ({
    locales: systemLocales(),
    appVersion: app.getVersion(),
    system: osSummary(),
    settings: store.get(),
    softwareRendering: process.argv.includes('--software-rendering') ||
      /^(disabled|unavailable|software)/.test(app.getGPUFeatureStatus().gpu_compositing || ''),
    reports: engine.reports.list().slice(0, 25),
    currentRun: engine.getCurrent(),
    guidance: supportGuidance(),
    platform: process.platform
  }));
  handler('run:start', async consent => {
    const keys = ['closeZoom', 'endMeeting', 'updates', 'cache', 'deep', 'launch', 'devices'];
    if (!consent || typeof consent !== 'object' || Array.isArray(consent)) {
      throw new Error('Choose the automations for this run first.');
    }
    const clean = {};
    for (const k of keys) clean[k] = consent[k] === true;
    const profile = ['quick', 'standard', 'deep'].includes(consent.profile) ? consent.profile : null;
    logManual('consent', 'Recovery started with selected automations', { profile, selected: keys.filter(k => clean[k]) });
    const result = await engine.run({ consent: clean, profile });
    await localizeOnce(result);
    return result;
  });
  handler('zoom:meeting', async () => ({ zoomRunning: await zoomRunning(), ...(await meetingInProgress()) }));
  handler('device:record', (device, status, detail) => {
    if (typeof detail !== 'string') throw new Error('Invalid device test.');
    const result = store.setDeviceTest(device, status, detail);
    if (status !== 'needs-confirm') logManual('device-test', `${device} test ${status === 'pass' ? 'passed' : 'failed'}`, {});
    return result;
  });
  handler('extension:open', async () => {
    const folder = app.isPackaged
      ? path.join(process.resourcesPath, 'chromium-extension')
      : path.join(__dirname, 'browser-extension', 'chromium');
    if (!fs.existsSync(path.join(folder, 'manifest.json'))) {
      throw new Error('The extension folder is missing from this installation.');
    }
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
    logManual('extension', 'Opened bundled Chromium extension folder');
    return { folder: path.basename(folder) };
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
    if (format === 'pdf' && localizing.has(id)) await localizing.get(id);
    const source = engine.reports.exportFile(id, format);
    if (!fs.existsSync(source)) throw new Error('Report file is not available.');
    const result = await dialog.showSaveDialog(window, {
      title: `Export ${format.toUpperCase()} report`,
      defaultPath: `MiPnP-1132-VETO-${id.slice(0, 8)}.${format}`,
      filters: [{ name: `${format.toUpperCase()} report`, extensions: [format] }]
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.copyFileSync(source, result.filePath);
    logManual('export', `Saved ${format.toUpperCase()} diagnostic report`, { report: id });
    return { cancelled: false };
  });
  handler('run:open', async (id, format) => {
    if (format === 'pdf' && localizing.has(id)) await localizing.get(id);
    const source = engine.reports.exportFile(id, format);
    if (!fs.existsSync(source)) throw new Error('Report file is not available.');
    const error = await shell.openPath(source);
    if (error) throw new Error(error);
    return true;
  });
  handler('store:read', () => store.get());
  handler('store:update', values => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Invalid settings.');
    const result = store.patch(values);
    if (!result.automaticZoomUpdates) pendingInstaller = null;
    if (result.minimizeToTray || result.backgroundMonitoring) setupTray();
    logManual('preferences', 'Updated autonomous workflow permissions', { changed: Object.keys(values).filter(k => k in result) });
    push('settings', result);
    return result;
  });
  handler('repair:preview', action => action === 'deep' ? deepPreview() : preview(action));
  handler('repair:apply', async action => {
    if (!['cache', 'dns', 'deep'].includes(action)) throw new Error('Unsupported repair.');
    const requested = action === 'deep' ? deepPreview() : preview(action);
    if (!(await confirmAction(requested.title, requested.detail + (requested.targets?.length ? `\n\nTargets: ${requested.targets.join(', ')}` : '')))) {
      return { cancelled: true };
    }
    return engine.lock.run('A repair', async () => {
      if (await zoomRunning()) throw new Error('Zoom may be in an active meeting. Fully quit Zoom before using repairs.');
      const result = action === 'deep' ? await backupDeepState(app.getPath('userData'))
        : action === 'cache' ? await backupCache(app.getPath('userData'))
        : await flushDns();
      let warning = result?.partial && result?.detail ? result.detail : null;
      if (action !== 'dns') {
        try { store.addBackup(result); }
        catch (error) {
          warning = `The recovery snapshot is safe on disk but could not be added to the list (${error.message}). It will be listed the next time the app starts.`;
        }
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
    if (!(await confirmAction('Restore previous snapshot', 'Zoom must be closed. Existing files will never be overwritten.'))) {
      return { cancelled: true };
    }
    return engine.lock.run('A restore', async () => {
      const result = backup.type === 'deep'
        ? await restoreDeepState(backup, app.getPath('userData'))
        : await restoreCache(backup, app.getPath('userData'));
      store.removeBackup(id);
      logManual('restore', `Restored ${result.restored.length} Zoom item(s)`, { backup_id: id });
      return { ok: true, restored: result.restored.length };
    });
  });
  handler('zoom:update', () => prepareUpdate(false));
  handler('zoom:launch', async () => {
    const zoom = await detectZoom();
    if (!zoom.installed) throw new Error('Zoom not detected.');
    const error = await shell.openPath(zoom.path);
    if (error) throw new Error(error);
    logManual('launch', 'Opened Zoom Workplace');
    return true;
  });
  handler('open:link', key => shell.openExternal(resolveAllowedLink(key, process.platform)));
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  app.setAppUserModelId('app.mipnp.pro.1132veto');
  store = new Store(app.getPath('userData'));
  try {
    const added = store.syncSnapshots(discoverSnapshots(app.getPath('userData')));
    if (added) logManual('recovery', `Found ${added} recovery snapshot(s) from an interrupted operation`);
  } catch (error) { console.error('Could not scan recovery snapshots:', error); }

  // Prune manual-actions.jsonl on startup according to retention days.
  try {
    pruneManualLog(path.join(app.getPath('userData'), 'runs', 'manual-actions.jsonl'), store.get().logRetentionDays || 30);
  } catch {}

  engine = new AutonomousEngine(app.getPath('userData'), store, {
    networkPreflight,
    mediaPermissions,
    prepareZoomUpdate: update => prepareUpdate(true, update, { authorised: true }),
    authorizeDeepReset: info => confirmAction(info.title, info.detail + '\n\nAffected files: ' + info.targets.join(', ')),
    launchZoom: async zoom => {
      if (await zoomRunning()) return { status: 'skipped', detail: 'Zoom already running.' };
      const error = await shell.openPath(zoom.path);
      if (error) throw Error(error);
      return { status: 'passed', detail: 'Signed/installed Zoom launch requested; sign-in outcome not independently verified.' };
    }
  });
  engine.on('event', event => push('task', event));
  engine.on('check', check => push('check', check));
  engine.on('start', info => push('start', info));
  engine.on('complete', report => {
    updateTrayMenu(`${report.outcome} (${report.readiness_score ?? '—'}/100)`);
    localizeOnce(report).then(() => push('complete', report));
  });

  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(Boolean(window && wc === window.webContents && permission === 'media')));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => Boolean(window && wc === window.webContents && permission === 'media'));

  register();
  buildWindow();
  if (store.get().minimizeToTray || store.get().backgroundMonitoring) setupTray();

  updateTimer = setInterval(async () => {
    if (pendingInstaller && !await zoomRunning() && (pendingInstaller.authorised || store.get().automaticZoomUpdates)) {
      const ready = pendingInstaller;
      pendingInstaller = null;
      let error;
      try { await verifyInstaller(ready.path); error = await shell.openPath(ready.path); }
      catch (e) { error = `Signature re-verification failed: ${e.message}`; }
      if (error) toast('Zoom installer could not open', error, 'error');
      else {
        logManual('zoom-update', `Opened staged Zoom ${ready.version} installer after Zoom exited`);
        toast('Zoom update ready', 'Finish the official installer process.', 'success');
      }
    }
  }, 20000);

  setTimeout(async () => {
    const r = await checkAppUpdate();
    if (r.status === 'available') {
      push('app-update', r);
      toast('MiPnP+ PRO 1132 VETO update available', `Version ${r.latest} is ready to download.`, 'success');
    }
  }, 15000);

  monitorTimer = setInterval(async () => {
    if (store.get().backgroundMonitoring && !engine.active && (tray || (window && !window.isDestroyed()))) {
      engine.run({ unattended: true }).catch(error => toast('Background scan could not finish', error.message, 'error'));
    }
  }, 15 * 60 * 1000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) buildWindow();
    else window?.show();
  });
}).catch(error => { console.error('Startup failed:', error); app.quit(); });

app.on('before-quit', () => {
  isQuitting = true;
  if (monitorTimer) clearInterval(monitorTimer);
  if (updateTimer) clearInterval(updateTimer);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) app.quit();
});
