'use strict';
// Automated local device verification (hardware inventory, camera frame luminance,
// microphone signal check, and speaker-to-microphone acoustic loopback with headphone fallback).
// Runs locally only on explicit user action; never transmits or stores audio/video.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.MiDeviceAutoTest = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  const TONE_A_HZ = 1046.5; // C6
  const TONE_B_HZ = 1318.5; // E6

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // A permission prompt can resolve after the UI has already timed out.
  async function openStream(pending, ms, label) {
    try {
      return await withTimeout(pending, ms, label);
    } catch (error) {
      Promise.resolve(pending).then(stream => {
        for (const track of stream.getTracks()) {
          try { track.stop(); } catch { /* already released */ }
        }
      }, () => {});
      throw error;
    }
  }

  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label || 'Timed out')), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * Analyze RGBA pixel buffer from a captured video frame.
   * Detects closed privacy shutters / black frames and frozen solid-color frames.
   */
  function analyzeFramePixels(rgba, width, height) {
    const totalPixels = Math.floor((rgba?.length || 0) / 4);
    if (!totalPixels) {
      return { meanLuminance: 0, stdDev: 0, nonBlackRatio: 0, isBlocked: true, isSolidColor: true };
    }
    let sum = 0;
    let sumSq = 0;
    let nonBlack = 0;
    for (let i = 0; i < totalPixels * 4; i += 4) {
      const y = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      sum += y;
      sumSq += y * y;
      if (y > 8) nonBlack++;
    }
    const mean = sum / totalPixels;
    const variance = Math.max(0, (sumSq / totalPixels) - (mean * mean));
    const stdDev = Math.sqrt(variance);
    const nonBlackRatio = nonBlack / totalPixels;
    const isBlocked = mean < 4 && stdDev < 2;
    const isSolidColor = !isBlocked && stdDev < 1.2;
    return {
      width: width || 0,
      height: height || 0,
      meanLuminance: Number(mean.toFixed(1)),
      stdDev: Number(stdDev.toFixed(1)),
      nonBlackRatio: Number(nonBlackRatio.toFixed(3)),
      isBlocked,
      isSolidColor
    };
  }

  /**
   * Analyze time-domain audio samples (Uint8Array centered at 128, or Float32Array in [-1, 1]).
   */
  function analyzeAudioSignal(samples) {
    const len = samples?.length || 0;
    if (!len) return { rms: 0, peak: 0, peakPct: 0, rmsPct: 0, nonZeroCount: 0, hasSignal: false };
    const isByte = samples instanceof Uint8Array || (typeof samples[0] === 'number' && samples[0] > 1.5);
    let sumSq = 0;
    let peak = 0;
    let nonZero = 0;
    for (let i = 0; i < len; i++) {
      const v = isByte ? (samples[i] - 128) / 128 : samples[i];
      const abs = Math.abs(v);
      if (abs > 0.0005) nonZero++;
      if (abs > peak) peak = abs;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / len);
    const peakPct = Math.round(Math.min(100, peak * 400));
    const rmsPct = Math.round(Math.min(100, rms * 400));
    const hasSignal = peak >= 0.004 || rms >= 0.002;
    return {
      rms: Number(rms.toFixed(5)),
      peak: Number(peak.toFixed(5)),
      peakPct,
      rmsPct,
      nonZeroCount: nonZero,
      hasSignal
    };
  }

  /**
   * Compute peak FFT magnitude (in dB) around targetHz ± toleranceHz.
   * Works with Float32Array from AnalyserNode.getFloatFrequencyData().
   */
  function bandPeakDb(freqDb, sampleRate, fftSize, targetHz, toleranceHz = 60) {
    if (!freqDb || !freqDb.length || !sampleRate || !fftSize) return -120;
    const hzPerBin = sampleRate / fftSize;
    const low = Math.max(0, Math.floor((targetHz - toleranceHz) / hzPerBin));
    const high = Math.min(freqDb.length - 1, Math.ceil((targetHz + toleranceHz) / hzPerBin));
    let maxDb = -140;
    for (let i = low; i <= high; i++) {
      const val = Number.isFinite(freqDb[i]) ? freqDb[i] : -140;
      if (val > maxDb) maxDb = val;
    }
    return Number(maxDb.toFixed(1));
  }

  /**
   * Decide whether acoustic loopback picked up the dual-frequency speaker chirp.
   */
  function detectLoopbackTone(baselineA, activeA, baselineB, activeB) {
    const deltaA = Number((activeA - baselineA).toFixed(1));
    const deltaB = Number((activeB - baselineB).toFixed(1));
    const bestDelta = Math.max(deltaA, deltaB);
    // A single transient or one unrelated frequency cannot verify a speaker.
    const dualMatch = deltaA >= 6 && deltaB >= 6 && activeA > -82 && activeB > -82;
    return {
      detected: dualMatch,
      deltaA,
      deltaB,
      bestDelta
    };
  }

  function friendlyMediaError(err, kind) {
    const name = err?.name || '';
    const label = kind === 'camera' ? 'Camera' : kind === 'mic' ? 'Microphone' : 'Audio';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return `${label} permission denied by OS or browser privacy settings.`;
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return `No ${label.toLowerCase()} hardware detected on this device.`;
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return `${label} is busy or locked by another application (e.g. Zoom).`;
    }
    return `${label} unavailable: ${err?.message || name || 'unknown error'}`;
  }

  /**
   * Stage 1: Silent hardware enumeration & permission status (never lights up camera LED).
   */
  async function probeInventory(nav, limit = 1500) {
    const n = nav || (typeof navigator !== 'undefined' ? navigator : null);
    const out = {
      supported: Boolean(n?.mediaDevices?.enumerateDevices),
      cameras: 0,
      mics: 0,
      speakers: 0,
      labelsVisible: false,
      permissions: { camera: 'unknown', microphone: 'unknown' }
    };
    if (!out.supported) return out;
    try {
      const list = await withTimeout(n.mediaDevices.enumerateDevices(), limit);
      for (const d of list || []) {
        if (d.kind === 'videoinput') out.cameras++;
        else if (d.kind === 'audioinput') out.mics++;
        else if (d.kind === 'audiooutput') out.speakers++;
        if (d.label) out.labelsVisible = true;
      }
    } catch { /* ignore */ }
    if (n.permissions?.query) {
      for (const perm of ['camera', 'microphone']) {
        try {
          const st = await withTimeout(n.permissions.query({ name: perm }), Math.min(500, limit));
          if (st?.state) out.permissions[perm] = st.state;
        } catch { /* Safari / Electron may throw for camera/mic permission queries */ }
      }
    }
    return out;
  }

  /**
   * Stage 2: Automated camera probe (~1.2s).
   * Opens video briefly, samples 2 frames onto a 64x36 offscreen canvas to check for black/blocked shutter,
   * and immediately releases the camera tracks.
   */
  async function probeCamera(opts = {}) {
    const md = opts.mediaDevices || (typeof navigator !== 'undefined' ? navigator.mediaDevices : null);
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const timeoutMs = opts.timeoutMs || 6500;

    if (!md?.getUserMedia) {
      return { status: 'fail', detail: 'Camera API unavailable in this environment.' };
    }
    onProgress({ stage: 'camera', device: 'camera', state: 'running', detail: 'Checking camera stream and frame output…' });

    let stream = null;
    const previewEl = opts.previewEl || null;
    const videoEl = previewEl || (doc ? doc.createElement('video') : null);
    let createdOwnPreview = false;

    try {
      try {
        stream = await openStream(
          md.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 } }, audio: false }),
          timeoutMs,
          'Camera did not respond in time'
        );
      } catch (e) {
        if (e?.name === 'OverconstrainedError') {
          stream = await openStream(md.getUserMedia({ video: true, audio: false }), timeoutMs, 'Camera did not respond in time');
        } else {
          throw e;
        }
      }

      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') {
        return { status: 'fail', detail: 'Camera track opened but is not live.' };
      }

      const settings = track.getSettings ? track.getSettings() : {};
      let width = settings.width || 0;
      let height = settings.height || 0;
      let frameStats = null;

      if (videoEl && doc?.createElement) {
        videoEl.muted = true;
        videoEl.playsInline = true;
        if (previewEl) previewEl.hidden = false;
        else createdOwnPreview = true;
        videoEl.srcObject = stream;
        await withTimeout(videoEl.play?.(), Math.min(timeoutMs, 2500), 'Camera playback timed out');

        // Wait up to 1.8s for first decoded frame
        const startWait = Date.now();
        while ((videoEl.readyState < 2 || !videoEl.videoWidth) && Date.now() - startWait < 1800) {
          await sleep(60);
        }
        if (videoEl.readyState < 2 || !videoEl.videoWidth) {
          return { status: 'fail', detail: 'Camera opened but no video frame arrived.' };
        }
        width = width || videoEl.videoWidth || 0;
        height = height || videoEl.videoHeight || 0;

        // Sample 2 frames 320ms apart to give auto-exposure a moment to settle
        const canvas = doc.createElement('canvas');
        canvas.width = 64;
        canvas.height = 36;
        const ctx2d = canvas.getContext ? canvas.getContext('2d', { willReadFrequently: true }) : null;
        if (ctx2d && videoEl.videoWidth > 0) {
          const sampleFrame = () => {
            ctx2d.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
            return analyzeFramePixels(data, width, height);
          };
          const first = sampleFrame();
          await sleep(opts.frameGapMs ?? 320);
          const second = sampleFrame();
          frameStats = second.meanLuminance >= first.meanLuminance ? second : first;
        }
      }

      const resLabel = width && height ? `${width}x${height}` : 'video';
      if (frameStats?.isBlocked) {
        return {
          status: 'fail',
          blocked: true,
          resolution: resLabel,
          frameStats,
          detail: `Camera opened (${resLabel}) but frame is black — check privacy shutter or lens cover.`
        };
      }
      const detail = frameStats
        ? `${resLabel} live video verified (brightness ${frameStats.meanLuminance}).`
        : `${resLabel} video track verified.`;
      return {
        status: 'pass',
        resolution: resLabel,
        label: track.label || '',
        frameStats,
        detail
      };
    } catch (err) {
      return { status: 'fail', detail: friendlyMediaError(err, 'camera') };
    } finally {
      if (stream) {
        for (const tr of stream.getTracks()) {
          try { tr.stop(); } catch { /* ignore */ }
        }
      }
      if (previewEl) {
        previewEl.srcObject = null;
        previewEl.hidden = true;
      } else if (createdOwnPreview && videoEl) {
        videoEl.srcObject = null;
      }
    }
  }

  /**
   * Play a short smooth-enveloped dual-tone chirp (C6 -> E6) and optionally measure FFT loopback.
   */
  async function playDualTone(ctx, gainLevel = 0.11, toneMs = 340, gapMs = 70) {
    const now = ctx.currentTime;
    const playOne = (freq, startOffset, durSec) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(gainLevel, now + startOffset + 0.025);
      gain.gain.setValueAtTime(gainLevel, now + startOffset + Math.max(0.03, durSec - 0.03));
      gain.gain.linearRampToValueAtTime(0.0001, now + startOffset + durSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + durSec + 0.01);
    };
    const dSec = toneMs / 1000;
    const gSec = gapMs / 1000;
    playOne(TONE_A_HZ, 0.02, dSec);
    playOne(TONE_B_HZ, 0.02 + dSec + gSec, dSec);
  }

  /**
   * Stages 3 & 4: Automated microphone signal check + speaker acoustic loopback test.
   * Falls back cleanly to standalone speaker tone + headphone prompt when mic is unavailable or silent.
   */
  async function probeAudioAndLoopback(opts = {}) {
    const md = opts.mediaDevices || (typeof navigator !== 'undefined' ? navigator.mediaDevices : null);
    const AudioCtx = opts.AudioContextCtor || (typeof AudioContext !== 'undefined' ? AudioContext : (typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null));
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const onLevel = typeof opts.onLevel === 'function' ? opts.onLevel : () => {};
    const micSampleMs = opts.micSampleMs ?? 800;
    const toneMs = opts.toneMs ?? 340;
    const gapMs = opts.gapMs ?? 70;
    const timeoutMs = opts.timeoutMs ?? 6000;

    let micStream = null;
    let ctx = null;
    let micResult = { status: 'fail', detail: 'Microphone test did not run.' };
    let speakerResult = { status: 'fail', detail: 'Speaker test did not run.' };

    onProgress({ stage: 'mic', device: 'mic', state: 'running', detail: 'Checking microphone input signal…' });

    try {
      if (md?.getUserMedia) {
        try {
          micStream = await openStream(
            md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false }),
            timeoutMs,
            'Microphone did not respond in time'
          );
        } catch (e) {
          if (e?.name === 'OverconstrainedError') {
            micStream = await openStream(md.getUserMedia({ audio: true, video: false }), timeoutMs, 'Microphone did not respond in time');
          } else {
            micResult = { status: 'fail', detail: friendlyMediaError(e, 'mic') };
          }
        }
      } else {
        micResult = { status: 'fail', detail: 'Microphone API unavailable in this environment.' };
      }

      if (!AudioCtx) {
        if (micStream) {
          const track = micStream.getAudioTracks()[0];
          micResult = track && track.readyState === 'live' && !track.muted
            ? { status: 'pass', detail: 'Microphone stream active (Web Audio analyser unavailable).' }
            : { status: 'fail', detail: 'Microphone stream is muted or inactive.' };
        }
        speakerResult = { status: 'fail', detail: 'Web Audio API unavailable for speaker test.' };
        return { mic: micResult, speaker: speakerResult };
      }

      ctx = new AudioCtx();
      if (['suspended', 'interrupted'].includes(ctx.state) && ctx.resume) {
        await withTimeout(ctx.resume(), Math.min(timeoutMs, 2000), 'Audio startup timed out');
      }

      let analyser = null;
      let baselineA = -120;
      let baselineB = -120;
      let peakRms = 0;
      let peakPct = 0;
      let totalNonZero = 0;
      let micTrack = null;

      if (micStream) {
        micTrack = micStream.getAudioTracks()[0] || null;
        analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.2;
        const source = ctx.createMediaStreamSource(micStream);
        source.connect(analyser);

        const timeBuf = new Uint8Array(analyser.fftSize);
        const freqBuf = new Float32Array(analyser.frequencyBinCount);
        const stepMs = 45;
        const loops = Math.max(3, Math.floor(micSampleMs / stepMs));
        // Compare against the loudest ambient sample, including intermittent noise.

        for (let i = 0; i < loops; i++) {
          analyser.getByteTimeDomainData(timeBuf);
          const stats = analyzeAudioSignal(timeBuf);
          peakRms = Math.max(peakRms, stats.rms);
          peakPct = Math.max(peakPct, stats.peakPct);
          totalNonZero += stats.nonZeroCount;
          onLevel(stats.peakPct);

          if (analyser.getFloatFrequencyData) {
            analyser.getFloatFrequencyData(freqBuf);
            baselineA = Math.max(baselineA, bandPeakDb(freqBuf, ctx.sampleRate, analyser.fftSize, TONE_A_HZ));
            baselineB = Math.max(baselineB, bandPeakDb(freqBuf, ctx.sampleRate, analyser.fftSize, TONE_B_HZ));
          }
          await sleep(stepMs);
        }

        if (!micTrack || micTrack.readyState !== 'live') {
          micResult = { status: 'fail', detail: 'Microphone track is not live.' };
        } else if (micTrack.muted) {
          micResult = { status: 'fail', muted: true, detail: 'Microphone is hardware or OS muted.' };
        } else if (totalNonZero === 0 && peakPct === 0) {
          micResult = { status: 'fail', peakPct: 0, detail: 'Microphone returned flatline silence — check mute switch or OS privacy.' };
        } else {
          micResult = {
            status: 'pass',
            peakPct,
            label: micTrack.label || '',
            detail: peakPct >= 2
              ? `Live microphone signal verified (peak ${peakPct}%).`
              : 'Live microphone stream verified (quiet room).'
          };
        }
      }

      // Stage 4: Play dual-tone chirp on speakers and listen via FFT loopback
      onProgress({ stage: 'speaker', device: 'speaker', state: 'running', detail: 'Playing dual-tone speaker check (listening for acoustic loopback)…' });
      await playDualTone(ctx, opts.gainLevel ?? 0.11, toneMs, gapMs);

      if (analyser && analyser.getFloatFrequencyData) {
        const freqBuf = new Float32Array(analyser.frequencyBinCount);
        const timeBuf = new Uint8Array(analyser.fftSize);
        const levelsA = [];
        const levelsB = [];

        // Listen during Tone A
        const samplesA = Math.max(3, Math.floor(toneMs / 55));
        for (let i = 0; i < samplesA; i++) {
          await sleep(55);
          analyser.getFloatFrequencyData(freqBuf);
          levelsA.push(bandPeakDb(freqBuf, ctx.sampleRate, analyser.fftSize, TONE_A_HZ));
          analyser.getByteTimeDomainData(timeBuf);
          onLevel(analyzeAudioSignal(timeBuf).peakPct);
        }
        await sleep(gapMs);
        // Listen during Tone B
        const samplesB = Math.max(3, Math.floor(toneMs / 55));
        for (let i = 0; i < samplesB; i++) {
          await sleep(55);
          analyser.getFloatFrequencyData(freqBuf);
          levelsB.push(bandPeakDb(freqBuf, ctx.sampleRate, analyser.fftSize, TONE_B_HZ));
          analyser.getByteTimeDomainData(timeBuf);
          onLevel(analyzeAudioSignal(timeBuf).peakPct);
        }

        // Require each band to rise in at least two separate samples.
        const sustained = levels => levels.sort((a, b) => b - a)[1] ?? -140;
        const lb = detectLoopbackTone(baselineA, sustained(levelsA), baselineB, sustained(levelsB));
        if (lb.detected && micTrack?.readyState === 'live' && !micTrack.muted) {
          speakerResult = {
            status: 'pass',
            method: 'loopback',
            deltaDb: lb.bestDelta,
            detail: `Verified automatically via acoustic loopback (+${lb.bestDelta} dB).`
          };
          // If acoustic loopback succeeded, microphone input is definitively working too!
          if (micResult.status !== 'pass') {
            micResult = {
              status: 'pass',
              method: 'loopback',
              detail: `Live microphone verified via acoustic loopback (+${lb.bestDelta} dB).`
            };
          }
        } else {
          speakerResult = {
            status: 'needs-confirm',
            method: 'manual-fallback',
            deltaDb: lb.bestDelta,
            detail: 'Test tone played. Not picked up by mic (normal with headphones) — confirm if you heard it.'
          };
        }
      } else {
        await sleep(toneMs * 2 + gapMs + 80);
        speakerResult = {
          status: 'needs-confirm',
          method: 'manual-fallback',
          detail: 'Test tone played (no mic available for loopback) — confirm if you heard it.'
        };
      }

      return { mic: micResult, speaker: speakerResult };
    } catch (err) {
      speakerResult = { status: 'fail', detail: friendlyMediaError(err, 'speaker') };
      return { mic: micResult, speaker: speakerResult };
    } finally {
      onLevel(0);
      if (micStream) {
        for (const tr of micStream.getTracks()) {
          try { tr.stop(); } catch { /* ignore */ }
        }
      }
      if (ctx) {
        try { await withTimeout(ctx.close(), Math.min(timeoutMs, 800)); } catch { /* ignore */ }
      }
    }
  }

  /**
   * Run full 4-stage automated device verification (inventory -> camera -> mic -> speaker loopback).
   */
  async function runAutomatedDeviceTest(opts = {}) {
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    onProgress({ stage: 'inventory', device: null, state: 'running', detail: 'Scanning available camera, microphone, and speaker hardware…' });
    const inventory = await probeInventory(opts.navigator, opts.inventoryTimeoutMs);

    let camera;
    if (inventory.supported && inventory.cameras === 0 && inventory.labelsVisible) {
      camera = { status: 'fail', detail: 'No camera hardware detected on this device.' };
    } else {
      camera = await probeCamera(opts);
    }
    onProgress({ stage: 'camera', device: 'camera', state: camera.status, detail: camera.detail });

    const { mic, speaker } = await probeAudioAndLoopback(opts);
    onProgress({ stage: 'mic', device: 'mic', state: mic.status, detail: mic.detail });
    onProgress({ stage: 'speaker', device: 'speaker', state: speaker.status, detail: speaker.detail });

    const results = { camera, mic, speaker };
    const passed = ['camera', 'mic', 'speaker'].filter(k => results[k].status === 'pass').length;
    const failed = ['camera', 'mic', 'speaker'].filter(k => results[k].status === 'fail').length;
    const needsConfirm = speaker.status === 'needs-confirm';

    const summary = failed > 0
      ? `${passed}/3 passed, ${failed} issue(s) found.`
      : needsConfirm
        ? 'Camera & mic passed. Confirm if you heard the speaker tone (headphone check).'
        : 'All 3 devices verified automatically (camera, microphone, speaker loopback).';

    onProgress({ stage: 'done', device: null, state: failed ? 'fail' : needsConfirm ? 'warn' : 'pass', detail: summary });
    return { inventory, camera, mic, speaker, summary, finishedAt: new Date().toISOString() };
  }

  return {
    TONE_A_HZ,
    TONE_B_HZ,
    analyzeFramePixels,
    analyzeAudioSignal,
    bandPeakDb,
    detectLoopbackTone,
    probeInventory,
    probeCamera,
    probeAudioAndLoopback,
    runAutomatedDeviceTest
  };
});
