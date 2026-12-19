'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isSupported } = require('./i18n');
const DEFAULTS = { notifications: true, diagnosticsAtLaunch: true, automaticZoomUpdates: true, reduceMotion: false, automaticSafeMaintenance: true, maintenanceConsent: true, advancedResetEnabled: true, startZoomAfterCare: true, closeZoomFirst: true, settingsVersion: 2, language: null, reportsInEnglish: false, theme: 'system', backgroundMonitoring: false, logRetentionDays: 30, history: [], backups: [] };
class Store {
  constructor(base) { this.file = path.join(base, 'state.json'); this.data = structuredClone(DEFAULTS); this.load(); }
  load() {
    try {
      const val = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        this.data = { ...structuredClone(DEFAULTS), ...val, history: Array.isArray(val.history) ? val.history.slice(-60) : [], backups: Array.isArray(val.backups) ? val.backups : [] };
        // v2.5: every automation starts ticked; the pre-run prompt is where the user unticks for a run.
        if ((val.settingsVersion || 1) < 2) Object.assign(this.data, { automaticZoomUpdates: true, automaticSafeMaintenance: true, maintenanceConsent: true, advancedResetEnabled: true, startZoomAfterCare: true, closeZoomFirst: true, settingsVersion: 2 });
      }
    } catch { /* first run, or invalid state: defaults */ }
  }
  save() { fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 }); fs.renameSync(tmp, this.file); }
  get() { return structuredClone(this.data); }
  patch(settings) {
    for (const key of ['notifications', 'diagnosticsAtLaunch', 'automaticZoomUpdates', 'reduceMotion', 'automaticSafeMaintenance', 'maintenanceConsent', 'advancedResetEnabled', 'startZoomAfterCare', 'closeZoomFirst', 'backgroundMonitoring', 'reportsInEnglish']) if (typeof settings[key] === 'boolean') this.data[key] = settings[key];
    if (['system','light','dark'].includes(settings.theme)) this.data.theme = settings.theme;
    if (typeof settings.language === 'string' && isSupported(settings.language)) this.data.language = settings.language;
    if (Number.isInteger(settings.logRetentionDays) && settings.logRetentionDays >= 7 && settings.logRetentionDays <= 365) this.data.logRetentionDays = settings.logRetentionDays;
    this.save(); return this.get();
  }
  record(event) {
    this.data.history.push({ at: new Date().toISOString(), ...event });
    this.data.history = this.data.history.slice(-60); this.save();
  }
  addBackup(b) { this.data.backups.push(b); this.save(); }
  // Latest camera / microphone / speaker test result, included in the next report.
  setDeviceTest(device, status, detail) {
    if (!['camera', 'mic', 'speaker'].includes(device) || !['pass', 'fail'].includes(status)) throw new Error('Invalid device test.');
    this.data.deviceTests = { ...(this.data.deviceTests || {}), [device]: { status, detail: String(detail || '').slice(0, 160), at: new Date().toISOString() } };
    this.save(); return this.data.deviceTests;
  }
  /** Adds snapshots found on disk that are missing from the list (e.g. after a crash). Returns how many were added. */
  syncSnapshots(found) {
    const known = new Set(this.data.backups.map(b => b.id)); let added = 0;
    for (const s of found || []) if (s && s.id && !known.has(s.id)) { this.data.backups.push({ ...s, recovered: true }); known.add(s.id); added++; }
    if (added) this.save();
    return added;
  }
  removeBackup(id) { this.data.backups = this.data.backups.filter(x => x.id !== id); this.save(); }
}
module.exports = { Store };
