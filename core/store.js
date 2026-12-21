'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isSupported } = require('./i18n');
const { writeJsonAtomic } = require('./recovery');

const RECOVERY_PROFILES = Object.freeze({
  quick: Object.freeze({
    id: 'quick',
    closeZoom: false,
    endMeeting: false,
    updates: false,
    cache: false,
    deep: false,
    launch: false,
    devices: false
  }),
  standard: Object.freeze({
    id: 'standard',
    closeZoom: true,
    endMeeting: false,
    updates: true,
    cache: true,
    deep: false,
    launch: true,
    devices: true
  }),
  deep: Object.freeze({
    id: 'deep',
    closeZoom: true,
    endMeeting: false,
    updates: true,
    cache: true,
    deep: true,
    launch: true,
    devices: true
  })
});

// All 6 recovery automations are enabled by default (profile: 'deep'), while the start prompt
// always lets the user review and untick anything before execution begins.
const DEFAULTS = {
  notifications: true,
  diagnosticsAtLaunch: true,
  automaticZoomUpdates: true,
  reduceMotion: false,
  automaticSafeMaintenance: true,
  maintenanceConsent: true,
  advancedResetEnabled: true,
  startZoomAfterCare: true,
  closeZoomFirst: true,
  autoDeviceTest: true,
  recoveryProfile: 'deep',
  minimizeToTray: false,
  settingsVersion: 4,
  language: null,
  reportsInEnglish: false,
  theme: 'system',
  backgroundMonitoring: false,
  logRetentionDays: 30,
  history: [],
  backups: []
};

const BOOLEAN_KEYS = [
  'notifications',
  'diagnosticsAtLaunch',
  'automaticZoomUpdates',
  'reduceMotion',
  'automaticSafeMaintenance',
  'maintenanceConsent',
  'advancedResetEnabled',
  'startZoomAfterCare',
  'closeZoomFirst',
  'autoDeviceTest',
  'minimizeToTray',
  'backgroundMonitoring',
  'reportsInEnglish'
];

class Store {
  constructor(base) {
    this.file = path.join(base, 'state.json');
    this.data = structuredClone(DEFAULTS);
    this.load();
  }
  load() {
    try {
      const val = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        this.data = {
          ...structuredClone(DEFAULTS),
          ...val,
          history: Array.isArray(val.history) ? val.history.slice(-60) : [],
          backups: Array.isArray(val.backups) ? val.backups : []
        };
        // v3.0 migration (settingsVersion 4): enable all 6 recovery automation defaults;
        // the start prompt always asks the user to review before executing.
        if ((val.settingsVersion || 1) < 4) {
          Object.assign(this.data, {
            autoDeviceTest: true,
            automaticZoomUpdates: true,
            automaticSafeMaintenance: true,
            maintenanceConsent: true,
            advancedResetEnabled: true,
            startZoomAfterCare: true,
            closeZoomFirst: true,
            recoveryProfile: 'deep',
            settingsVersion: 4
          });
        }
      }
    } catch { /* first run, or invalid state: defaults */ }
  }
  save() {
    writeJsonAtomic(this.file, this.data);
  }
  get() { return structuredClone(this.data); }
  patch(settings) {
    for (const key of BOOLEAN_KEYS) {
      if (typeof settings[key] === 'boolean') this.data[key] = settings[key];
    }
    if (['system', 'light', 'dark'].includes(settings.theme)) this.data.theme = settings.theme;
    if (['quick', 'standard', 'deep'].includes(settings.recoveryProfile)) this.data.recoveryProfile = settings.recoveryProfile;
    if (typeof settings.language === 'string' && isSupported(settings.language)) this.data.language = settings.language;
    if (Number.isInteger(settings.logRetentionDays) && settings.logRetentionDays >= 7 && settings.logRetentionDays <= 365) {
      this.data.logRetentionDays = settings.logRetentionDays;
    }
    this.save();
    return this.get();
  }
  record(event) {
    this.data.history.push({ at: new Date().toISOString(), ...event });
    this.data.history = this.data.history.slice(-60);
    this.save();
  }
  addBackup(b) { this.data.backups.push(b); this.save(); }
  // Latest camera / microphone / speaker test result, included in the next report.
  setDeviceTest(device, status, detail) {
    // An unconfirmed headphone check must not reuse an earlier speaker pass.
    if (device === 'speaker' && status === 'needs-confirm') {
      const tests = { ...this.data.deviceTests };
      delete tests.speaker;
      this.data.deviceTests = tests;
      this.save();
      return tests;
    }
    if (!['camera', 'mic', 'speaker'].includes(device) || !['pass', 'fail'].includes(status)) {
      throw new Error('Invalid device test.');
    }
    this.data.deviceTests = {
      ...(this.data.deviceTests || {}),
      [device]: { status, detail: String(detail || '').slice(0, 160), at: new Date().toISOString() }
    };
    this.save();
    return this.data.deviceTests;
  }
  /** Adds snapshots found on disk that are missing from the list (e.g. after a crash). Returns how many were added. */
  syncSnapshots(found) {
    const known = new Set(this.data.backups.map(b => b.id));
    let added = 0;
    for (const s of found || []) {
      if (s && s.id && !known.has(s.id)) {
        this.data.backups.push({ ...s, recovered: true });
        known.add(s.id);
        added++;
      }
    }
    if (added) this.save();
    return added;
  }
  removeBackup(id) { this.data.backups = this.data.backups.filter(x => x.id !== id); this.save(); }
}

module.exports = { Store, RECOVERY_PROFILES, DEFAULTS };
