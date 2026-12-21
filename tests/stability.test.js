'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { fitWindow, watchDisplays } = require('../core/display-fit');
const auto = require('../renderer/device-autotest');
const { summaryHtml } = require('../core/summary-html');
const { translator } = require('../core/i18n');
const { reportLines, reportAnsi } = require('../core/report');
const { Store } = require('../core/store');
const hang = () => new Promise(() => {});
const live = stopped => {
  const track = { readyState: 'live', stop: stopped };
  return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] };
};

test('a stalled inventory and permission query cannot block completion', { timeout: 1500 }, async () => {
  const nav = { mediaDevices: { enumerateDevices: hang }, permissions: { query: hang } };
  const result = await auto.runAutomatedDeviceTest({ navigator: nav, inventoryTimeoutMs: 10 });
  assert.equal(result.camera.status, 'fail');
  assert.ok(result.finishedAt);
});

test('a camera granted after timeout is immediately released', { timeout: 1000 }, async () => {
  let resolve, stopped = 0;
  const mediaDevices = { getUserMedia: () => new Promise(r => { resolve = r; }) };
  assert.equal((await auto.probeCamera({ mediaDevices, timeoutMs: 10 })).status, 'fail');
  resolve(live(() => stopped++));
  await new Promise(setImmediate);
  assert.equal(stopped, 1);
});

test('hung video playback, interrupted audio and stalled shutdown release both streams', { timeout: 1500 }, async () => {
  let stopped = 0;
  const previewEl = { play: hang };
  const result = await auto.runAutomatedDeviceTest({
    timeoutMs: 15, previewEl, document: { createElement() {} },
    mediaDevices: { getUserMedia: async () => live(() => stopped++) },
    AudioContextCtor: class { state = 'interrupted'; resume = hang; close = hang; }
  });
  assert.match(result.camera.detail, /playback timed out/);
  assert.match(result.speaker.detail, /startup timed out/);
  assert.equal(stopped, 2);
  assert.equal(previewEl.srcObject, null);
});

test('display removal clamps both axes, coalesces changes and unregisters', async () => {
  const area = { x: -800, y: -500, width: 800, height: 480 };
  assert.deepEqual(fitWindow(area), area);
  const screen = Object.assign(new EventEmitter(), { getDisplayMatching: () => ({ workArea: area }) });
  const calls = [];
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isMaximized: () => false, isFullScreen: () => false, isMinimized: () => false,
    getBounds: () => ({ x: 100, y: 50, width: 1400, height: 920 }),
    setMinimumSize: (...args) => calls.push(args), setBounds: b => calls.push(b)
  });
  watchDisplays(win, screen);
  screen.emit('display-removed');
  screen.emit('display-metrics-changed');
  await new Promise(r => setTimeout(r, 260));
  assert.deepEqual(calls, [[800, 480], area]);
  win.emit('closed');
  assert.equal(screen.listenerCount('display-removed'), 0);
});

test('a pending headphone confirmation invalidates the previous speaker result', () => {
  const state = Object.create(Store.prototype);
  state.data = {}; state.save = () => {};
  state.setDeviceTest('speaker', 'pass', 'Old result');
  assert.deepEqual(state.setDeviceTest('speaker', 'needs-confirm', ''), {});
});

test('PDF template embeds app fonts and palette; incomplete runs never claim success', () => {
  for (const theme of ['light','dark']) {
    const html = summaryHtml({ outcome: 'Incomplete' }, translator(null), { theme });
    assert.ok(html.includes(require('../core/design-tokens.json').themes[theme].bg));
    assert.match(html, /font\/woff2;base64/);
    assert.match(html, /Share Tech Mono/);
    assert.doesNotMatch(html, /Nothing needs attention|No action needed/);
  }
});

test('device details are present in all human-readable summaries', () => {
  const r = { device_tests: { mic: { status:'fail', detail:'Audio startup timed out' } } };
  for (const output of [reportLines(r).join('\n'),reportAnsi(r),summaryHtml(r, translator(null))]) {
    assert.match(output, /Audio startup timed out/);
  }
});

test('one loud frequency alone cannot verify the speaker', () => {
  assert.equal(auto.detectLoopbackTone(-100, -30, -99, -98).detected, false);
  assert.equal(auto.detectLoopbackTone(-100, -98, -99, -30).detected, false);
});

test('warning and failure pills share dimensions and the entire report footer is grey', () => {
  const checks = ['warn','fail'].map(status => ({ status, name: status, detail: 'Issue' }));
  for (const theme of ['light','dark']) {
    const html = summaryHtml({ checks }, translator(null), { theme });
    const palette = require('../core/design-tokens.json').themes[theme];
    assert.equal(html.match(/class="tag"/g).length, 2);
    assert.match(html, /\.tag\{[^}]*width:58\.5pt;height:15pt/);
    assert.ok(html.match(/\.foot\{[^}]+/)[0].includes('color:' + palette.muted));
    assert.ok(html.includes('.foot .brand .p{color:inherit}'));
  }
});
