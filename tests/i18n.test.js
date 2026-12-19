'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const i18n = require('../core/i18n');
const root = path.join(__dirname, '..');
const load = code => i18n.translator(require(`../locales/${code}.js`));

test('i18n: 14 languages, every catalogue complete and in step with en.txt', () => {
  assert.equal(i18n.LANGS.length, 14);
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-locales.js'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const n = fs.readFileSync(path.join(root, 'locales', 'en.txt'), 'utf8').trim().split('\n').length;
  for (const code of i18n.CODES.filter(c => c !== 'en')) assert.equal(Object.keys(require(`../locales/${code}.js`).strings).length, n, code);
});

test('i18n: system language detection picks a supported language, else English', () => {
  assert.equal(i18n.detect(['pt-BR', 'en-GB']), 'pt');
  assert.equal(i18n.detect(['zh-Hans-CN']), 'zh');
  assert.equal(i18n.detect(['sv-SE', 'de-DE']), 'de');
  assert.equal(i18n.detect(['sv-SE']), 'en');
  assert.equal(i18n.detect([]), 'en');
  assert.equal(i18n.info('ar').dir, 'rtl');
});

test('i18n: engine messages with numbers, nested phrases and lists translate; unknown text stays English', () => {
  const de = load('de');
  assert.equal(de.tr('Zoom found. Version 6.3.1.'), 'Zoom gefunden. Version 6.3.1.');
  assert.equal(de.tr('Health: Zoom installation'), 'Zustand: Zoom-Installation');
  assert.equal(de.tr('Tasks: 26 · warnings: 0 · changes: 1'), 'Aufgaben: 26 · Warnungen: 0 · Änderungen: 1');
  assert.match(de.tr('Camera: OK (1280x720 video received.) · Microphone: problem (No sound detected from the microphone.)'), /^Kamera: OK .* · Mikrofon: Problem/);
  assert.equal(de.tr('Something the catalogue has never seen.'), 'Something the catalogue has never seen.');
  assert.equal(de.t('Continue in {0}', 'Deutsch'), 'Weiter auf Deutsch');
  assert.equal(i18n.translator(null).t('{0} passed', 3), '3 passed');
  for (const code of ['ja', 'ar', 'hi', 'ko', 'zh']) assert.notEqual(load(code).tr('Start Complete Recovery'), 'Start Complete Recovery', code);
});

test('i18n: every sentence with inline markup on the app page has a catalogue entry', () => {
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const en = new Set(fs.readFileSync(path.join(root, 'locales', 'en.txt'), 'utf8').trim().split('\n').map(l => l.split('\t')[1]));
  const units = [...html.matchAll(/data-i18n-html>([\s\S]*?)<\/(li|div)>/g)].map(m => m[1].replace(/\s+/g, ' ').trim());
  assert.ok(units.length >= 12);
  for (const u of units) assert.ok(en.has(u), u);
  assert.match(html, /<dialog id="lang-dialog"/); assert.match(html, /id="pref-language"/); assert.match(html, /id="pref-report-en"/);
  assert.match(html, /<script src="\.\.\/core\/i18n\.js" defer><\/script>/);
});

test('i18n: language and "Reports in English" are saved settings', () => {
  const { Store } = require('../core/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mipnp-i18n-'));
  const store = new Store(dir);
  assert.equal(store.get().language, null); assert.equal(store.get().reportsInEnglish, false);
  store.patch({ language: 'ja', reportsInEnglish: true });
  assert.equal(store.get().language, 'ja'); assert.equal(store.get().reportsInEnglish, true);
  store.patch({ language: 'xx' });
  assert.equal(store.get().language, 'ja', 'unsupported languages are ignored');
});

test('i18n: translated summary page is right-to-left for Arabic and uses the translated headings', () => {
  const { summaryHtml } = require('../core/summary-html');
  const r = { run_id: 'abc', started_at: '2026-12-19T00:00:00Z', finished_at: '2026-12-19T00:01:00Z', outcome: 'Ready', readiness_score: 100, checks: [], tasks: [{ id: 'system', label: 'System & architecture', status: 'passed', started_at: '2026-12-19T00:00:01Z' }], system: { os: 'macOS 15' }, zoom: {} };
  const ar = summaryHtml(r, load('ar'));
  assert.match(ar, /<html lang="ar" dir="rtl">/); assert.ok(ar.includes('النظام والبنية'));
  const ja = summaryHtml(r, load('ja'));
  assert.ok(ja.includes('診断レポート')); assert.ok(ja.includes('システムとアーキテクチャ'));
  assert.doesNotMatch(ja, /<script/i, 'print page carries no scripts');
});
