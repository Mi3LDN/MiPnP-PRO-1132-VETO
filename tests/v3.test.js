'use strict';
// v3.0.0 comprehensive test suite:
// - Platform & security fixes (MIME types, HttpOnly session cookie, URL token scrub, macOS vm_stat RAM,
//   Windows helper process detection, EXDEV directory fallback, macOS privilege-aware DNS flush)
// - Modular CheckRegistry / RepairRegistry & stable action IDs
// - New media probes (clock skew, TLS issuer / SSL proxy detection, RFC 5389 STUN UDP probe)
// - Correlated Root-Cause Triage Engine & Recovery Profiles (quick, standard, deep)
// - Structured i18n keys, manual-actions log rotation, unified design tokens & v3.0 UI contracts
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const { parseMacVmStat, zoomRunning, score, check } = require('../core/diagnostics');
const { moveNoReplace } = require('../core/recovery');
const { flushDns } = require('../core/repairs');
const { clockSkewCheck, tlsIssuerCheck, udpMediaProbe, buildStunBindingRequest } = require('../core/media-probes');
const { analyzeReport } = require('../core/triage');
const { CheckRegistry, RepairRegistry, ACTION_IDS, MUTATING_REPAIR_ACTIONS } = require('../core/registry');
const { Store, RECOVERY_PROFILES } = require('../core/store');
const { AutonomousEngine } = require('../core/engine');
const { pruneManualLog, reportLines } = require('../core/report');
const i18n = require('../core/i18n');

const root = path.join(__dirname, '..');
const tmp = (prefix = 'veto-v3-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('v3.0: browser-server serves .webp and .ttf assets with HttpOnly session cookie and bridge scrubs ?t=', { timeout: 25000 }, async () => {
  const dataDir = tmp('veto-v3-srv-');
  const proc = spawn(process.execPath, [path.join(root, 'browser-server.js')], {
    env: { ...process.env, VETO_NO_BROWSER: '1', VETO_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    let buf = '';
    const url = await Promise.race([
      new Promise((resolve, reject) => {
        proc.stdout.on('data', chunk => {
          buf += chunk.toString();
          const m = buf.match(/LOCAL_URL=(http:\/\/127\.0\.0\.1:\d+\/renderer\/index\.html\?t=[a-f0-9]+)/);
          if (m) resolve(m[1]);
        });
        proc.on('exit', code => reject(new Error(`Server exited ${code}: ${buf}`)));
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Server timeout')), 6000))
    ]);
    const base = url.replace(/renderer\/index\.html\?.*/, '');
    const pageRes = await fetch(url);
    assert.equal(pageRes.status, 200);
    const setCookie = pageRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /veto_session=[a-f0-9]+/i);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    const cookieHeader = setCookie.split(';')[0];

    // Cookie alone authenticates API calls without ?t= in the URL
    const bootRes = await fetch(base + 'api/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}'
    });
    assert.equal(bootRes.status, 200);

    // .webp assets are served with correct Content-Type (no more 415 Unsupported Media Type)
    const webpRes = await fetch(base + 'assets/logo.webp');
    assert.equal(webpRes.status, 200);
    assert.match(webpRes.headers.get('content-type') || '', /image\/webp/);

    // Verify .ttf and .webp are both registered in browser-server.js MIME map
    const srvSrc = fs.readFileSync(path.join(root, 'browser-server.js'), 'utf8');
    assert.match(srvSrc, /'\.webp':\s*'image\/webp'/);
    assert.match(srvSrc, /'\.ttf':\s*'font\/ttf'/);

    // Client bridge scrubs ?t= from browser URL bar immediately
    const bridgeSrc = fs.readFileSync(path.join(root, 'renderer', 'bridge-browser.js'), 'utf8');
    assert.match(bridgeSrc, /history\.replaceState/);
    assert.match(bridgeSrc, /credentials:\s*'same-origin'/);
  } finally {
    proc.kill('SIGINT');
    if (proc.exitCode === null) await once(proc, 'exit').catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('v3.0: macOS vm_stat parser calculates realistic available memory (free + inactive + speculative + purgeable)', () => {
  const sample = [
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
    'Pages free:                               10000.',
    'Pages active:                            200000.',
    'Pages inactive:                          150000.',
    'Pages speculative:                        20000.',
    'Pages purgeable:                          30000.'
  ].join('\n');
  const gb = parseMacVmStat(sample);
  const expectedGb = ((10000 + 150000 + 20000 + 30000) * 16384) / (1024 ** 3);
  assert.ok(Math.abs(gb - expectedGb) < 1e-6);
  assert.equal(parseMacVmStat('unparseable output'), null);
});

test('v3.0: Windows zoomRunning detects ZoomWebviewHost.exe and zTscoder.exe helpers', async () => {
  const webview = await zoomRunning('win32', async () => ({ ok: true, output: '"explorer.exe","1"\r\n"ZoomWebviewHost.exe","412"\r\n' }));
  assert.equal(webview, true);
  const recorder = await zoomRunning('win32', async () => ({ ok: true, output: '"zTscoder.exe","512"\r\n' }));
  assert.equal(recorder, true);
  const clean = await zoomRunning('win32', async () => ({ ok: true, output: '"explorer.exe","1"\r\n"notepad.exe","2"\r\n' }));
  assert.equal(clean, false);
});

test('v3.0: score() avoids double-penalizing overlapping hardware guidance checks', () => {
  const overlap = [
    check('memory', 'Available memory', 'warn', 'Low'),
    check('ram-target', 'RAM target', 'warn', '8 GB installed'),
    check('storage', 'Free storage', 'warn', 'Low'),
    check('recording-space', 'Recording headroom', 'warn', 'Low')
  ];
  const single = [
    check('memory', 'Available memory', 'warn', 'Low'),
    check('storage', 'Free storage', 'warn', 'Low')
  ];
  // ram-target and recording-space should not double-deduct when memory/storage already warned
  assert.equal(score(overlap), score(single));
});

test('v3.0: moveNoReplace handles cross-volume EXDEV directory moves cleanly without overwriting', () => {
  const dir = tmp('veto-exdev-');
  try {
    const src = path.join(dir, 'src-dir');
    const nested = path.join(src, 'sub');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'cache.dat'), 'hello-exdev');
    const dest = path.join(dir, 'dest-dir');

    // Simulate EXDEV on cross-volume rename of src (while sibling stage -> dest succeeds)
    const origRename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from === src) { const e = new Error('cross-device link'); e.code = 'EXDEV'; throw e; }
      return origRename(from, to);
    };
    try {
      moveNoReplace(src, dest);
    } finally {
      fs.renameSync = origRename;
    }
    assert.equal(fs.existsSync(src), false);
    assert.equal(fs.readFileSync(path.join(dest, 'sub', 'cache.dat'), 'utf8'), 'hello-exdev');

    // Never overwrites an existing destination
    const src2 = path.join(dir, 'src-2');
    fs.writeFileSync(src2, 'new');
    assert.throws(() => moveNoReplace(src2, dest), { code: 'EEXIST' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.0: macOS flushDns handles unprivileged mDNSResponder cleanly and supports optional elevate hook', async () => {
  const partial = await flushDns({
    platform: 'darwin',
    run: async (cmd) => {
      if (cmd === '/usr/bin/killall') throw new Error('Operation not permitted');
      return { stdout: '' };
    }
  });
  assert.equal(partial.refreshed, true);
  assert.equal(partial.partial, true);
  assert.equal(partial.requiresAdmin, true);
  assert.match(partial.manualCommand, /mDNSResponder/);

  const elevated = await flushDns({
    platform: 'darwin',
    run: async (cmd) => {
      if (cmd === '/usr/bin/killall') throw new Error('Operation not permitted');
      return { stdout: '' };
    },
    elevate: async () => ({ ok: true })
  });
  assert.equal(elevated.refreshed, true);
  assert.equal(elevated.partial, false);
  assert.equal(elevated.requiresAdmin, false);
});

test('v3.0: media-probes validates clock skew, TLS issuer (corporate SSL proxy), and STUN UDP packet format', async () => {
  const now = Date.now();
  const okClock = await clockSkewCheck({ fetchDate: async () => now + 2000, now: () => now });
  assert.equal(okClock.status, 'pass');

  const warnClock = await clockSkewCheck({ fetchDate: async () => now + 60_000, now: () => now });
  assert.equal(warnClock.status, 'warn');

  const failClock = await clockSkewCheck({ fetchDate: async () => now - 180_000, now: () => now });
  assert.equal(failClock.status, 'fail');

  const publicTls = await tlsIssuerCheck({
    probeCert: async () => ({ ok: true, issuerOrg: 'DigiCert Inc', issuerCn: 'DigiCert Global G2 TLS RSA SHA256 2020 CA1', validTo: '2027-01-01' })
  });
  assert.equal(publicTls.status, 'pass');

  const corpTls = await tlsIssuerCheck({
    probeCert: async () => ({ ok: true, issuerOrg: 'Zscaler Inc.', issuerCn: 'Zscaler Intermediate Root CA', validTo: '2027-01-01' })
  });
  assert.equal(corpTls.status, 'warn');
  assert.match(corpTls.detail, /Zscaler/i);

  const { buf, txId } = buildStunBindingRequest();
  assert.equal(buf.length, 20);
  assert.equal(buf.readUInt16BE(0), 0x0001); // Binding Request
  assert.equal(buf.readUInt32BE(4), 0x2112a442); // RFC 5389 Magic Cookie
  assert.equal(txId.length, 12);

  const udpOk = await udpMediaProbe({ probe: async () => ({ ok: true, rttMs: 24 }) });
  assert.equal(udpOk.status, 'pass');
  const udpBlocked = await udpMediaProbe({ probe: async () => ({ ok: false, reason: 'timeout' }) });
  assert.equal(udpBlocked.status, 'warn');
});

test('v3.0: Root-Cause Triage Engine correlates VPN+jitter, clock skew+TLS, SSL proxy, and clean-device Error 1132', () => {
  const clockTls = analyzeReport({
    checks: [
      check('clock-skew', 'System clock', 'fail', 'Clock off by 240s'),
      check('secure', 'HTTPS/TLS', 'fail', 'Certificate not yet valid')
    ],
    zoom: { installed: true, version: '7.2.5', update: { status: 'current' } }
  });
  assert.equal(clockTls.primaryDiagnosis.id, 'clock_skew_tls');
  assert.equal(clockTls.primaryDiagnosis.severity, 'critical');

  const sslProxy = analyzeReport({
    checks: [
      check('tls-issuer', 'TLS issuer', 'warn', 'Certificate issued by Zscaler Root CA (corporate proxy)'),
      check('secure', 'HTTPS/TLS', 'pass', 'Verified')
    ],
    zoom: { installed: true, version: '7.2.5', update: { status: 'current' } }
  });
  assert.equal(sslProxy.primaryDiagnosis.id, 'ssl_inspection_proxy');

  const vpnJitter = analyzeReport({
    checks: [
      check('jitter', 'Jitter', 'fail', '95 ms jitter'),
      check('media-udp', 'UDP media', 'warn', 'UDP blocked')
    ],
    network: { vpnDetected: true },
    zoom: { installed: true, version: '7.2.5', update: { status: 'current' } }
  });
  assert.equal(vpnJitter.primaryDiagnosis.id, 'vpn_realtime_degradation');

  const healthy = analyzeReport({
    checks: [
      check('dns', 'DNS', 'pass', 'ok'),
      check('secure', 'HTTPS/TLS', 'pass', 'ok'),
      check('install', 'Zoom', 'pass', 'ok')
    ],
    zoom: { installed: true, version: '7.2.5', update: { status: 'current' } }
  });
  assert.equal(healthy.primaryDiagnosis.id, 'device_ready');
  assert.match(healthy.error1132Assessment, /account-level restriction/i);
});

test('v3.0: CheckRegistry runs platform-filtered checks in parallel with bounded concurrency', async () => {
  const reg = new CheckRegistry();
  let concurrent = 0, peak = 0;
  for (let i = 0; i < 6; i++) {
    reg.register({
      id: `c${i}`,
      name: `Check ${i}`,
      category: 'test',
      platforms: i === 5 ? ['win32'] : ['darwin', 'win32', 'linux'],
      run: async () => {
        concurrent++;
        peak = Math.max(peak, concurrent);
        await new Promise(r => setTimeout(r, 15));
        concurrent--;
        return check(`c${i}`, `Check ${i}`, 'pass', 'ok');
      }
    });
  }
  const results = await reg.runAll({ platform: 'darwin', concurrency: 3 });
  assert.equal(results.length, 5);
  assert.ok(peak >= 2 && peak <= 3, `expected bounded concurrency 2..3, got ${peak}`);
  assert.ok(MUTATING_REPAIR_ACTIONS.has(ACTION_IDS.CACHE_REFRESH));
  assert.ok(MUTATING_REPAIR_ACTIONS.has(ACTION_IDS.DNS_FLUSH));
  assert.ok(new RepairRegistry().list().length === 0);
});

test('v3.0: Recovery Profiles, schema_version 2, stable action_id post-check, and manual log rotation', async () => {
  assert.equal(RECOVERY_PROFILES.quick.cache, false);
  assert.equal(RECOVERY_PROFILES.standard.cache, true);
  assert.equal(RECOVERY_PROFILES.standard.deep, false);
  assert.equal(RECOVERY_PROFILES.deep.deep, true);

  const dir = tmp('veto-v3-eng-');
  try {
    let scans = 0;
    const zoom = { installed: true, version: '7.2.5', update: { status: 'current', currentVersion: '7.2.5', latestVersion: '7.2.5' } };
    const engine = new AutonomousEngine(dir, new Store(dir), {
      osSummary: () => ({ os: 'Test OS', arch: 'x64' }),
      detectZoom: async () => zoom,
      zoomRunning: async () => false,
      closeZoom: async () => ({ status: 'passed', closed: false, detail: 'not running' }),
      scan: async cb => {
        scans++;
        const list = [check('dns', 'DNS', scans > 1 ? 'pass' : 'fail', 'test'), check('install', 'Zoom', 'pass', 'ok')];
        list.forEach(cb);
        return { checks: list, zoom };
      },
      eligibleCachePaths: () => [],
      networkPreflight: async () => ({ status: 'passed', detail: 'ok' }),
      mediaPermissions: async () => ({ status: 'skipped', detail: 'manual' }),
      flushDns: async () => ({ refreshed: true, partial: false, results: [{ command: 'flush', ok: true }] })
    });
    const r = await engine.run({ profile: 'standard' });
    assert.equal(r.schema_version, 2);
    assert.equal(r.profile, 'standard');
    assert.ok(r.triage?.primaryDiagnosis);
    assert.equal(scans, 2, 'mutating action_id triggered independent post-repair verification scan');
    assert.ok(r.changes.some(c => c.action_id === ACTION_IDS.DNS_FLUSH));
    assert.match(reportLines(r).join('\n'), /ROOT-CAUSE TRIAGE/);

    // Log rotation prunes entries older than 30 days
    const logPath = path.join(dir, 'manual-actions.jsonl');
    const oldDate = new Date(Date.now() - 45 * 86400_000).toISOString();
    const freshDate = new Date().toISOString();
    fs.writeFileSync(logPath, `${JSON.stringify({ at: oldDate, label: 'old' })}\n${JSON.stringify({ at: freshDate, label: 'fresh' })}\n`);
    const kept = pruneManualLog(logPath, 30, 500);
    assert.equal(kept, 1);
    assert.doesNotMatch(fs.readFileSync(logPath, 'utf8'), /"old"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.0: structured i18n key helper supports named placeholders with safe fallback', () => {
  const L = i18n.translator({ code: 'de', keys: { 'triage.ready': 'Ready ({score}/100)' } });
  assert.equal(L.k('triage.ready', 'Fallback {score}', { score: 100 }), 'Ready (100/100)');
  assert.equal(L.k('triage.missing', 'Score: {score}', { score: 85 }), 'Score: 85');
});

test('v3.0: unified design tokens, clean website hygiene, extension parity, and upgraded renderer UI', () => {
  const tokens = JSON.parse(fs.readFileSync(path.join(root, 'core', 'design-tokens.json'), 'utf8'));
  assert.equal(tokens.version, '3.0.0');
  assert.equal(tokens.themes.dark.accent, '#FDBF0F');
  assert.equal(tokens.themes.dark.bg, '#16181D');

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'browser-extension', 'chromium', 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, require('../package.json').version);
  const popup = fs.readFileSync(path.join(root, 'browser-extension', 'chromium', 'popup.html'), 'utf8');
  assert.match(popup, /#16181D/);
  assert.match(popup, /#FDBF0F/);
  assert.doesNotMatch(popup, /#f6d16d|#FACC15|JetBrains Mono/i);

  const site = fs.readFileSync(path.join(root, 'website', 'index.html'), 'utf8');
  assert.doesNotMatch(site, /claude:search/i, 'leaked claude:search meta tag must be removed');
  assert.ok(site.includes(`1132 VETO v${require('../package.json').version}`));

  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  for (const id of ['st-warn', 'st-info', 'i-clock-skew', 'i-tls-issuer', 'i-media-udp', 'check-inspector', 'triage-panel', 'history-button', 'history-drawer', 'pref-tray']) {
    assert.ok(html.includes(`id="${id}"`), `Missing v3.0 UI element: ${id}`);
  }
  assert.equal((html.match(/class="profile-card/g) || []).length, 3, 'Three Recovery Profile cards');

  const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 'build.yml'), 'utf8');
  assert.doesNotMatch(yml, /uses:\s*actions\/[a-z-]+@v\d+\b/, 'GitHub Actions must be pinned to commit SHAs');
});

test('v3.0: squared equal-width header lockup, logo colour #FDBF0F, standard regular UI font, footer policy/guide links, and colour-coded console summary', () => {
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
  const cliJs = fs.readFileSync(path.join(root, 'cli.js'), 'utf8');
  const guideHtml = fs.readFileSync(path.join(root, 'website', 'guide.html'), 'utf8');

  // Narrow ANSI header with Share Tech Mono, Barlow Condensed UI, #FDBF0F 1132, transparent PRO cutout in white box
  assert.doesNotMatch(css, /ai-lines\.svg|JetBrains Mono|--mono/);
  assert.match(css, /\.brand-text\{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:4px;width:130px;direction:ltr\}/);
  assert.match(css, /\.brand-byline\{[^}]*justify-content:space-between;width:100%;font:400 22px\/\.85 var\(--display\)/);
  assert.match(css, /\.wm-line\{[^}]*justify-content:space-between;width:100%;font:400 25px\/\.82 var\(--display\)/);
  assert.match(css, /\.wm-1132\{color:var\(--accent\)\}/);
  assert.match(css, /\.brand-tag\{[^}]*justify-content:space-between;width:100%;margin-top:2px;font:400 13\.5px\/1 var\(--display\)/);
  assert.match(css, /\.console-rows\{[^}]*var\(--display\)/);
  assert.match(css, /\.foot\{[^}]*var\(--font\)/);
  assert.match(html, /<img src="\.\.\/assets\/logo\.webp"[^>]*class="brand-mark">/);
  assert.match(html, /<mask id="pro-cutout">[\s\S]*?>PRO<\/text><\/mask>[\s\S]*?<rect[^>]*fill="#FFFFFF" mask="url\(#pro-cutout\)"\/>/);
  assert.match(html, /<span class="wm-line"><span class="wm-1132">1132<\/span><span class="wm-veto">VETO<\/span><\/span>/);
  assert.match(html, /<span class="brand-tag"><span>ZOOM<\/span><span>HEALTH<\/span><span>CHECK<\/span><\/span>/);

  // Footer updated and gap-filler removed
  assert.doesNotMatch(html, /NO ACCOUNT-RESTRICTION BYPASS/);
  assert.match(html, /<span class="foot-brand" translate="no">MiPnP\+ PRO 1132 VETO<\/span>/);
  assert.doesNotMatch(html, /foot-brand[^>]*>[^<]*ZOOM HEALTH CHECK/);
  for (const doc of ['guide', 'prelaunch', 'privacy', 'terms', 'security']) {
    assert.ok(html.includes(`data-doc="${doc}"`), `Missing footer link for ${doc}`);
    assert.ok(html.includes(`id="doc-pane-${doc}"`), `Missing modal pane for ${doc}`);
  }
  // Pre-launch install guide covers both macOS Gatekeeper and Windows SmartScreen
  assert.match(html, /com\.apple\.quarantine/);
  assert.match(html, /SmartScreen/);
  assert.match(guideHtml, /com\.apple\.quarantine/);
  assert.match(guideHtml, /SmartScreen/);

  // Sticky flush header with clear scroll buffer gap + fade-out veil, Settings -> expanded Advanced controls shortcut, and pre-run review prompt
  assert.match(css, /\.header-wrap\{position:sticky;top:0;z-index:20;padding:12px 0 8px;margin:0 0 18px;background:var\(--bg\)\}/);
  assert.match(css, /\.header-wrap::after\{[^}]*pointer-events:none;background:linear-gradient\(180deg,var\(--bg\) 0%,transparent 100%\)\}/);
  assert.match(css, /\.extras\{[^}]*scroll-margin-top:122px/);
  assert.match(html, /id="settings-drawer"[\s\S]*?id="open-advanced-controls"[\s\S]*?Advanced controls, recovery &amp; device tests/);
  assert.match(appJs, /\$\('open-advanced-controls'\)\?\.addEventListener\('click',[\s\S]*?adv\.open = true;[\s\S]*?adv\.scrollIntoView\(/);
  assert.match(appJs, /async function start\(\)\s*\{[\s\S]*?const consent = await askRunOptions\(\);/);

  // Eased readiness meter counter transition on run completion + colour-coded console summary
  assert.match(appJs, /easeOutCubic/);
  assert.match(appJs, /requestAnimationFrame\(tick\)/);
  assert.match(appJs, /showReadiness\(score,\s*report\.outcome,\s*\{\s*animate:\s*!redraw\s*\}\)/);
  assert.match(appJs, /function buildConsoleSummaryElement\(/);
  assert.match(appJs, /console-summary/);
  assert.match(css, /\.console-summary\{/);
  assert.match(cliJs, /COLOUR-CODED SUMMARY REPORT/);
});


