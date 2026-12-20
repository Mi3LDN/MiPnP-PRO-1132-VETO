'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const auto = require('../renderer/device-autotest');
const { Store, RECOVERY_PROFILES } = require('../core/store');
const root = path.resolve(__dirname, '..');

test('analyzeFramePixels detects blocked black shutter vs live lit camera frame', () => {
  // All-black 8x4 RGBA frame
  const black = new Uint8ClampedArray(8 * 4 * 4);
  for (let i = 3; i < black.length; i += 4) black[i] = 255;
  const blocked = auto.analyzeFramePixels(black, 640, 360);
  assert.equal(blocked.isBlocked, true);
  assert.equal(blocked.meanLuminance, 0);

  // Real scene with varying brightness
  const lit = new Uint8ClampedArray(8 * 4 * 4);
  for (let p = 0; p < 32; p++) {
    const v = 40 + (p * 6);
    lit[p * 4] = v;
    lit[p * 4 + 1] = Math.min(255, v + 10);
    lit[p * 4 + 2] = Math.max(0, v - 15);
    lit[p * 4 + 3] = 255;
  }
  const live = auto.analyzeFramePixels(lit, 640, 360);
  assert.equal(live.isBlocked, false);
  assert.ok(live.meanLuminance > 80);
  assert.ok(live.stdDev > 20);
});

test('analyzeAudioSignal distinguishes flatline silence from live microphone signal', () => {
  const flat = new Uint8Array(256).fill(128);
  const s0 = auto.analyzeAudioSignal(flat);
  assert.equal(s0.hasSignal, false);
  assert.equal(s0.peakPct, 0);

  const wave = new Uint8Array(256);
  for (let i = 0; i < wave.length; i++) wave[i] = Math.round(128 + 30 * Math.sin(i * 0.25));
  const s1 = auto.analyzeAudioSignal(wave);
  assert.equal(s1.hasSignal, true);
  assert.ok(s1.peakPct >= 50);
  assert.ok(s1.rms > 0.1);
});

test('bandPeakDb and detectLoopbackTone distinguish acoustic loopback from headphones', () => {
  const sampleRate = 48000;
  const fftSize = 2048;
  const baseBins = new Float32Array(fftSize / 2).fill(-92);
  const activeBins = new Float32Array(fftSize / 2).fill(-91);
  // Inject strong peak at TONE_A_HZ (1046.5 Hz) and TONE_B_HZ (1318.5 Hz)
  const binA = Math.round(auto.TONE_A_HZ / (sampleRate / fftSize));
  const binB = Math.round(auto.TONE_B_HZ / (sampleRate / fftSize));
  activeBins[binA] = -48;
  activeBins[binB] = -50;

  const baseA = auto.bandPeakDb(baseBins, sampleRate, fftSize, auto.TONE_A_HZ);
  const actA = auto.bandPeakDb(activeBins, sampleRate, fftSize, auto.TONE_A_HZ);
  const baseB = auto.bandPeakDb(baseBins, sampleRate, fftSize, auto.TONE_B_HZ);
  const actB = auto.bandPeakDb(activeBins, sampleRate, fftSize, auto.TONE_B_HZ);

  const heard = auto.detectLoopbackTone(baseA, actA, baseB, actB);
  assert.equal(heard.detected, true);
  assert.ok(heard.bestDelta >= 40);

  const headphones = auto.detectLoopbackTone(-92, -91, -92, -90);
  assert.equal(headphones.detected, false);
});

test('runAutomatedDeviceTest runs full pass with acoustic loopback and releases all tracks', async () => {
  let camStopped = false;
  let micStopped = false;
  let ctxClosed = false;
  let toneStartedCount = 0;

  const mockMediaDevices = {
    enumerateDevices: async () => [
      { kind: 'videoinput', label: 'FaceTime HD' },
      { kind: 'audioinput', label: 'MacBook Mic' },
      { kind: 'audiooutput', label: 'MacBook Speakers' }
    ],
    getUserMedia: async constraints => {
      if (constraints.video) {
        const track = { readyState: 'live', label: 'FaceTime HD', getSettings: () => ({ width: 1280, height: 720 }), stop: () => { camStopped = true; } };
        return { getVideoTracks: () => [track], getTracks: () => [track] };
      }
      const track = { readyState: 'live', muted: false, label: 'MacBook Mic', stop: () => { micStopped = true; } };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    }
  };

  class MockAudioContext {
    constructor() { this.sampleRate = 48000; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createMediaStreamSource() { return { connect: () => {} }; }
    createAnalyser() {
      return {
        fftSize: 2048,
        frequencyBinCount: 1024,
        smoothingTimeConstant: 0.2,
        getByteTimeDomainData: arr => { for (let i = 0; i < arr.length; i++) arr[i] = 128 + (i % 2 === 0 ? 12 : -12); },
        getFloatFrequencyData: arr => {
          arr.fill(-90);
          if (toneStartedCount > 0) {
            const binA = Math.round(auto.TONE_A_HZ / (48000 / 2048));
            const binB = Math.round(auto.TONE_B_HZ / (48000 / 2048));
            arr[binA] = -42;
            arr[binB] = -44;
          }
        }
      };
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: { setValueAtTime: () => {} },
        connect: () => {},
        start: () => { toneStartedCount++; },
        stop: () => {}
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} },
        connect: () => {}
      };
    }
    async close() { ctxClosed = true; }
  }

  const res = await auto.runAutomatedDeviceTest({
    navigator: { mediaDevices: mockMediaDevices },
    mediaDevices: mockMediaDevices,
    AudioContextCtor: MockAudioContext,
    document: null,
    micSampleMs: 60,
    toneMs: 60,
    gapMs: 10,
    frameGapMs: 10
  });

  assert.equal(res.camera.status, 'pass');
  assert.equal(res.mic.status, 'pass');
  assert.equal(res.speaker.status, 'pass');
  assert.equal(res.speaker.method, 'loopback');
  assert.equal(camStopped, true, 'camera track released');
  assert.equal(micStopped, true, 'mic track released');
  assert.equal(ctxClosed, true, 'AudioContext closed');
});

test('runAutomatedDeviceTest falls back cleanly to headphone confirmation when loopback is quiet', async () => {
  const mockMediaDevices = {
    enumerateDevices: async () => [
      { kind: 'videoinput', label: 'Built-in Webcam' },
      { kind: 'audioinput', label: 'Headset Mic' }
    ],
    getUserMedia: async constraints => {
      if (constraints.video) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      const track = { readyState: 'live', muted: false, label: 'Headset Mic', stop: () => {} };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    }
  };

  class QuietAudioContext {
    constructor() { this.sampleRate = 48000; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createMediaStreamSource() { return { connect: () => {} }; }
    createAnalyser() {
      return {
        fftSize: 2048,
        frequencyBinCount: 1024,
        getByteTimeDomainData: arr => { for (let i = 0; i < arr.length; i++) arr[i] = 128 + (i % 3 === 0 ? 5 : -5); },
        getFloatFrequencyData: arr => { arr.fill(-92); }
      };
    }
    createOscillator() { return { type: 'sine', frequency: { setValueAtTime: () => {} }, connect: () => {}, start: () => {}, stop: () => {} }; }
    createGain() { return { gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} }, connect: () => {} }; }
    async close() {}
  }

  const res = await auto.runAutomatedDeviceTest({
    navigator: { mediaDevices: mockMediaDevices },
    mediaDevices: mockMediaDevices,
    AudioContextCtor: QuietAudioContext,
    document: null,
    micSampleMs: 60,
    toneMs: 60,
    gapMs: 10
  });

  assert.equal(res.camera.status, 'fail');
  assert.match(res.camera.detail, /permission denied/i);
  assert.equal(res.mic.status, 'pass');
  assert.equal(res.speaker.status, 'needs-confirm');
  assert.match(res.speaker.detail, /headphones/i);
});

test('UI, Store, and browser bridge wire automated device testing cleanly without CSP violations', () => {
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
  const bridge = fs.readFileSync(path.join(root, 'renderer', 'bridge-browser.js'), 'utf8');

  assert.ok(html.includes('./device-autotest.js'));
  assert.ok(html.includes('id="test-all-devices"'));
  assert.ok(html.includes('id="device-auto-grid"'));
  assert.ok(html.includes('id="run-devices"'));
  assert.ok(html.includes('id="pref-devices"'));
  assert.doesNotMatch(html, /\sstyle="/, 'CSP-safe: zero inline styles');
  assert.match(appJs, /runAutomatedDevices/);
  assert.match(bridge, /recordDeviceTest/);
  assert.equal(RECOVERY_PROFILES.quick.devices, false);
  assert.equal(RECOVERY_PROFILES.standard.devices, true);
  assert.equal(RECOVERY_PROFILES.deep.devices, true);
});
