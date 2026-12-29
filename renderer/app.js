'use strict';
(() => {
  const api = window.veto || null;
  const browserMode = api?.transport === 'web';
  const I18N = window.MiI18n;
  const EN = I18N.translator(null);
  let L = EN;
  const t = (s, ...a) => L.t(s, ...a);
  const tr = s => L.tr(s);

  const $ = id => document.getElementById(id);
  const taskRows = new Map();
  const checks = new Map();
  let selectedCheckId = null;
  let current = null;
  let busy = false;
  let starting = false;
  let prefs = {};
  let backups = [];
  let historyItems = [];
  let appUpdate = null;
  let runChoices = null;
  let selectedProfile = 'standard';
  let systemInfo = null;
  const media = { camera: null, mic: null, ctx: null, raf: null, peak: 0 };

  const UIH = window.VetoUiHelpers || {};
  const AUTOMATION_NAMES = UIH.AUTOMATION_NAMES || {
    devices: 'Automated device check',
    closeZoom: 'Close Zoom',
    updates: 'Zoom updates',
    cache: 'Cache refresh',
    deep: 'Advanced state refresh',
    launch: 'Start Zoom'
  };

  const PROFILE_PRESETS = UIH.PROFILE_PRESETS || {
    quick: { closeZoom: false, endMeeting: false, updates: false, cache: false, deep: false, launch: false, devices: false },
    standard: { closeZoom: true, endMeeting: false, updates: true, cache: true, deep: false, launch: true, devices: true },
    deep: { closeZoom: true, endMeeting: false, updates: true, cache: true, deep: true, launch: true, devices: true }
  };

  const escapeHTML = UIH.escapeHTML || (v => String(v ?? '').replace(/[&<>"']/g, x => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[x])));

  // One colour rule everywhere: 100 green, 75-99 amber, below 75 red.
  const toneFor = UIH.toneFor || (n => (n === null || n === undefined || Number.isNaN(n)) ? 'none' : n >= 100 ? 'pass' : n >= 75 ? 'warn' : 'fail');

  function notify(message, error = false) {
    const div = document.createElement('div');
    div.className = 'notice' + (error ? ' error' : '');
    div.textContent = message;
    $('notifications').append(div);
    setTimeout(() => div.remove(), 4800);
  }

  async function safeCall(fn, label = 'Task did not complete') {
    try { return await fn(); }
    catch (error) {
      notify(t(label) + ': ' + tr(error?.message || String(error)), true);
      return null;
    }
  }

  // ---- Theme ----
  function applyTheme(theme) {
    const modeName = ['system', 'light', 'dark'].includes(theme) ? theme : 'system';
    if (modeName === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', modeName);
    if ($('pref-theme')) $('pref-theme').value = modeName;
  }

  // ---- Safe static text translation ----
  const originals = new WeakMap();
  const attrOriginals = new WeakMap();
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];

  function translateStatic(root = document.body) {
    const walk = node => {
      if (node.nodeType === 3) {
        if (!originals.has(node)) originals.set(node, node.nodeValue);
        const en = originals.get(node);
        if (en.trim()) node.nodeValue = tr(en);
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.closest('[translate="no"]') || ['SCRIPT', 'STYLE', 'svg', 'SVG'].includes(node.nodeName)) return;
      if (node.dataset.dyn !== undefined) return;
      const saved = attrOriginals.get(node) || {};
      for (const a of ATTRS) {
        if (node.hasAttribute(a)) {
          if (!(a in saved)) saved[a] = node.getAttribute(a);
          node.setAttribute(a, tr(saved[a]));
        }
      }
      attrOriginals.set(node, saved);
      if (node.hasAttribute('data-i18n-html')) {
        if (!('html' in saved)) saved.html = node.innerHTML.replace(/\s+/g, ' ').trim();
        // Safe restricted template parse for trusted bundled locale strings only
        const translated = tr(saved.html);
        const tpl = document.createElement('template');
        tpl.innerHTML = translated;
        for (const bad of tpl.content.querySelectorAll('script,style,iframe,object,embed')) bad.remove();
        node.replaceChildren(tpl.content);
        return;
      }
      for (const c of [...node.childNodes]) walk(c);
    };
    walk(root);
  }

  function loadLocale(code) {
    return new Promise(resolve => {
      if (code === 'en' || !I18N.isSupported(code)) return resolve(null);
      const have = (window.MIPNP_LOCALES || {})[code];
      if (have) return resolve(have);
      const s = document.createElement('script');
      s.src = `../locales/${code}.js`;
      s.onload = () => resolve((window.MIPNP_LOCALES || {})[code] || null);
      s.onerror = () => resolve(null);
      document.head.append(s);
    });
  }

  async function applyLanguage(code) {
    const data = await loadLocale(code);
    L = I18N.translator(data);
    document.documentElement.lang = L.code;
    document.documentElement.dir = L.dir;
    translateStatic();
    refreshDynamic();
  }

  function refreshDynamic() {
    setChecks();
    renderInspector();
    renderConsole(true);
    mode(busy);
    showAutomations(busy ? runChoices : defaultChoices());
    if (current?.finished_at) onComplete(current, true);
    else idleText();
    if (systemInfo) showSystem(systemInfo.system, systemInfo.platform);
    summaryCounts();
    populatePreferences();
    renderBackups();
    renderHistory();
  }

  function languageTiles(selected, detected) {
    $('lang-grid').innerHTML = I18N.LANGS.map(l =>
      `<button type="button" class="lang-tile${l.code === selected ? ' sel' : ''}" data-lang="${l.code}" aria-pressed="${l.code === selected}">`
      + `<span class="lt-native" lang="${l.code}"${l.dir ? ` dir="${l.dir}"` : ''}>${escapeHTML(l.name)}</span>`
      + `<span class="lt-en">${escapeHTML(t(l.english))}</span>`
      + (l.code === detected ? `<span class="lt-auto">${escapeHTML(t('Detected'))}</span>` : '')
      + `<svg class="lt-tick" aria-hidden="true"><use href="#st-pass"/></svg></button>`
    ).join('');
    $('lang-continue').textContent = t('Continue in {0}', I18N.info(selected).name);
  }

  function askLanguage(detected) {
    const dlg = $('lang-dialog');
    let chosen = detected;
    languageTiles(chosen, detected);
    return new Promise(resolve => {
      const pick = async e => {
        const b = e.target.closest('[data-lang]');
        if (!b) return;
        chosen = b.dataset.lang;
        await applyLanguage(chosen);
        languageTiles(chosen, detected);
      };
      $('lang-grid').addEventListener('click', pick);
      dlg.addEventListener('cancel', e => e.preventDefault());
      $('lang-continue').onclick = () => {
        $('lang-grid').removeEventListener('click', pick);
        dlg.close();
        resolve(chosen);
      };
      dlg.showModal();
    });
  }

  async function saveLanguage(code) {
    if (api) {
      const r = await safeCall(() => api.saveSettings({ language: code }), 'Setting could not be saved');
      if (r) prefs = r;
    } else prefs.language = code;
  }

  // ---- Progress, Readiness & Mode ----
  function showProgress(n, label) {
    const pct = Math.max(0, Math.min(100, Math.round(n)));
    $('progress-fill').style.width = pct + '%';
    $('progress-track').setAttribute('aria-valuenow', String(pct));
    $('progress-label').textContent = pct + '%';
    $('progress-track').dataset.tone = toneFor(pct);
    if (label) $('current-task').textContent = label;
  }

  let meterAnimFrame = null;
  let meterDisplayedScore = null;

  let softwareRendering = false;
  function prefersReducedMotion() {
    return document.body.classList.contains('reduced-motion')
      || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function showReadiness(score, outcome, opts = {}) {
    if (meterAnimFrame) {
      cancelAnimationFrame(meterAnimFrame);
      meterAnimFrame = null;
    }
    const has = Number.isFinite(score);
    const target = has ? Math.max(0, Math.min(100, Math.round(score))) : null;
    const finalTone = toneFor(target);
    $('result-status').textContent = outcome ? tr(outcome) : t('Awaiting preflight');
    $('result-status').dataset.tone = finalTone;

    if (!has) {
      meterDisplayedScore = null;
      $('readiness-score').textContent = '—';
      $('meter').dataset.tone = 'none';
      $('meter').style.setProperty('--pct', 0);
      return;
    }

    const startVal = Number.isFinite(meterDisplayedScore) ? meterDisplayedScore : 0;
    const shouldAnimate = opts.animate !== false && !prefersReducedMotion() && startVal !== target && typeof requestAnimationFrame === 'function';
    if (!shouldAnimate) {
      meterDisplayedScore = target;
      $('readiness-score').textContent = String(target);
      $('meter').dataset.tone = finalTone;
      $('meter').style.setProperty('--pct', target);
      return;
    }

    const duration = 820;
    const startedAt = performance.now();
    const easeOutCubic = p => 1 - Math.pow(1 - p, 3);
    const tick = now => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = easeOutCubic(progress);
      const value = startVal + (target - startVal) * eased;
      const rounded = Math.round(value);
      meterDisplayedScore = rounded;
      $('readiness-score').textContent = String(rounded);
      $('meter').style.setProperty('--pct', value.toFixed(2));
      $('meter').dataset.tone = progress >= 1 ? finalTone : toneFor(rounded);
      if (progress < 1) {
        meterAnimFrame = requestAnimationFrame(tick);
      } else {
        meterAnimFrame = null;
        meterDisplayedScore = target;
        $('readiness-score').textContent = String(target);
        $('meter').style.setProperty('--pct', target);
        $('meter').dataset.tone = finalTone;
      }
    };
    meterAnimFrame = requestAnimationFrame(tick);
  }

  const heading = (a, b) => `${escapeHTML(a)}<br><span>${escapeHTML(b)}</span>`;

  function mode(isRunning) {
    busy = isRunning;
    $('run-button').disabled = isRunning || !api;
    $('stop-button').hidden = !isRunning;
    document.body.classList.toggle('running', isRunning);
    $('run-button').classList.toggle('glow', !isRunning);
    $('run-button').classList.toggle('in-progress', isRunning);
    $('run-icon').innerHTML = `<use href="#${isRunning ? 'spinner' : 'play'}"/>`;
    $('run-icon').classList.toggle('spin', isRunning);
    $('run-label').textContent = isRunning ? t('Recovery in Progress...') : t('Start Complete Recovery');
    $('led').classList.toggle('active', isRunning);
    $('engine-status').textContent = isRunning ? t('ENGINE ACTIVE') : current?.finished_at ? t('WORKFLOW FINISHED') : t('SYSTEM STANDBY');
    if (isRunning) {
      $('hero-heading').innerHTML = heading(t('Performing full recovery.'), t('Watching every step.'));
      $('hero-description').textContent = t('Each task appears once in the console and updates in place. Meeting safety takes priority.');
    }
  }

  function idleText() {
    if (busy || current?.finished_at) return;
    $('hero-heading').innerHTML = heading(t('Full Zoom recovery.'), t('One controlled process.'));
    $('hero-description').textContent = t('MiPnP+ PRO 1132 VETO checks your device, clock, TLS chain, and Zoom media path, correlates root causes, applies approved repairs safely, and writes a complete report.');
    $('run-ref').textContent = t('NOT STARTED');
    if (!taskRows.size) {
      $('live-text').textContent = t('Ready. Press Start Complete Recovery to choose a profile or automations.');
      $('current-task').textContent = t('No task in progress');
      showReadiness(null, null);
    }
    $('report-outcome').textContent = t('Not yet assessed');
    $('report-badge').textContent = t('AWAITING RUN');
    $('report-explanation').textContent = t('The end-of-run result will appear here, with root-cause triage, verification outcomes, deferred steps, and backup references.');
  }

  function loadPlatformBrand(platform) {
    const name = platform === 'darwin' ? 'apple' : platform === 'win32' ? 'windows' : null;
    const img = $('os-brand');
    const svgIcon = document.querySelector('#os-info .os-icon');
    if (!img || !name) {
      if (img) img.hidden = true;
      if (svgIcon) svgIcon.hidden = false;
      return;
    }
    img.onload = () => { img.hidden = false; if (svgIcon) svgIcon.hidden = true; };
    img.onerror = () => { img.hidden = true; if (svgIcon) svgIcon.hidden = false; };
    img.src = `../assets/brands/${name}.png`;
  }

  function showSystem(sys, platform) {
    if (!sys) return;
    systemInfo = { system: sys, platform };
    const icon = platform === 'darwin' ? 'os-darwin' : platform === 'win32' ? 'os-win32' : 'os-web';
    $('os-icon-use').setAttribute('href', '#' + icon);
    $('sum-os-icon').setAttribute('href', '#' + icon);
    loadPlatformBrand(platform);
    $('os-name').textContent = sys.os || t('Detected system');
    $('os-cpu').textContent = sys.processor || `${sys.arch || ''} · ${sys.cores || '?'} cores`;
    $('sum-system').textContent = sys.os || '—';
    $('sum-system-sub').textContent = `${sys.memoryGb || '?'} GB RAM · ${sys.cores || '?'} cores`;
  }

  // ---- Console (incremental patching to preserve scroll & selection) ----
  const STATES = ['passed', 'failed', 'warning', 'deferred', 'skipped', 'running'];
  const STATUS_WORD = { passed: 'passed', failed: 'failed', warning: 'warning', deferred: 'deferred', skipped: 'skipped', running: 'running' };
  const TAGS = { passed: 'PASS', failed: 'FAIL', warning: 'WARN', deferred: 'HOLD', skipped: 'SKIP', running: 'RUN ' };

  function buildConsoleRowElement(r) {
    const stat = STATES.includes(r.status) ? r.status : 'skipped';
    const detail = r.status === 'running' ? t('Running…') : tr(r.detail);
    const div = document.createElement('div');
    div.className = `console-row ${stat}`;
    div.dataset.task = r.id;
    div.innerHTML = `<span class="time">[${escapeHTML(r.started)}]</span>`
      + `<span class="state ${stat}" title="${escapeHTML(t(STATUS_WORD[stat]))}">[ ${TAGS[stat]} ]</span>`
      + `<div><div class="task-detail">${escapeHTML(tr(r.label))}</div>`
      + `<div class="detail">${r.status === 'running' ? '<span class="caret">▌</span> ' : '› '}${escapeHTML(detail)}</div></div>`
      + `<span class="duration">${r.status === 'running' ? '…' : Number(r.elapsed || 0) + 'ms'}</span>`;
    return div;
  }

  function matchesConsoleFilter(r) {
    const search = $('log-search').value.trim().toLowerCase();
    const filter = $('log-filter').value;
    if (filter !== 'all' && r.status !== filter) return false;
    if (!search) return true;
    return [tr(r.label), tr(r.detail), t(STATUS_WORD[r.status] || 'skipped')]
      .some(x => String(x || '').toLowerCase().includes(search));
  }

  function buildConsoleSummaryElement(report) {
    if (!report?.finished_at) return null;
    const score = report.readiness_score;
    const tone = toneFor(score);
    const allChecks = Array.isArray(report.checks) ? report.checks : [];
    const passed = allChecks.filter(c => c.status === 'pass').length;
    const warned = allChecks.filter(c => c.status === 'warn').length;
    const failed = allChecks.filter(c => c.status === 'fail').length;
    const info = allChecks.filter(c => c.status === 'info').length;
    const net = report.network_quality || {};
    const triage = report.triage?.primaryDiagnosis;
    const nextSteps = [
      ...(report.triage?.actionPlan || []).map(a => tr(a.title)),
      ...allChecks.filter(c => ['fail', 'warn'].includes(c.status) && c.recommendation).map(c => tr(c.recommendation))
    ].filter((v, i, arr) => v && arr.indexOf(v) === i).slice(0, 3);
    if (!nextSteps.length) nextSteps.push(t('No action needed. Join your Zoom meeting as normal.'));

    const statusTag = s => s === 'pass' ? '[PASS]' : s === 'warn' ? '[WARN]' : s === 'info' ? '[INFO]' : '[FAIL]';
    const checkLines = allChecks.map(c => {
      const st = checkVisualState(c);
      return `<div class="cs-check"><span class="cs-tag ${st}">${statusTag(st)}</span>`
        + `<span class="cs-check-name">${escapeHTML(tr(c.name || c.id))}</span>`
        + `<span class="cs-check-detail">— ${escapeHTML(tr(c.detail || ''))}</span></div>`;
    }).join('');

    const div = document.createElement('div');
    div.className = `console-summary tone-${tone}`;
    div.id = 'console-summary-report';
    div.innerHTML = `<div class="cs-head">`
      + `<span class="cs-title">═══ MiPnP+ PRO 1132 VETO · ${escapeHTML(t('SUMMARY REPORT'))} ═══</span>`
      + `<span class="cs-score ${tone}">${escapeHTML(tr(report.outcome || 'Done'))} · ${score ?? '—'}/100</span>`
      + `</div>`
      + `<div class="cs-meta">`
      + `<span><b>${escapeHTML(t('RUN'))}:</b> ${escapeHTML(String(report.run_id || '').slice(0, 8).toUpperCase())} (${escapeHTML(String(report.profile || 'standard').toUpperCase())})</span>`
      + `<span><b>${escapeHTML(t('CHECKS'))}:</b> <span class="tone-pass">${passed} pass</span> · <span class="tone-warn">${warned} warn</span> · <span class="tone-fail">${failed} fail</span>${info ? ` · ${info} info` : ''}</span>`
      + `<span><b>${escapeHTML(t('ZOOM'))}:</b> ${escapeHTML(report.zoom?.installed ? `v${report.zoom.version || '?'}` : t('Not detected'))}</span>`
      + `<span><b>${escapeHTML(t('NETWORK'))}:</b> ${net.latency_ms != null ? `${net.latency_ms}ms / jitter ${net.jitter_ms ?? '—'}ms / ${net.download_mbps ?? '—'} Mbps` : escapeHTML(t('Not measured'))}</span>`
      + `</div>`
      + (triage ? `<div class="cs-triage ${escapeHTML(triage.severity || 'ok')}">`
        + `<div class="cs-triage-title">${escapeHTML(t('TRIAGE'))}: ${escapeHTML(tr(triage.title))}</div>`
        + `<div>${escapeHTML(tr(triage.summary || ''))}</div>`
        + (report.triage?.error1132Assessment ? `<div><b>1132:</b> ${escapeHTML(tr(report.triage.error1132Assessment))}</div>` : '')
        + `</div>` : '')
      + (checkLines ? `<div class="cs-section">${escapeHTML(t('CHECK BREAKDOWN'))}</div><div class="cs-checks">${checkLines}</div>` : '')
      + `<div class="cs-section">${escapeHTML(t('NEXT STEPS'))}</div>`
      + `<ol class="cs-steps">${nextSteps.map(s => `<li>${escapeHTML(s)}</li>`).join('')}</ol>`;
    return div;
  }

  function renderConsole(forceRebuild = false) {
    const box = $('console-rows');
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    const rows = [...taskRows.values()].filter(matchesConsoleFilter);
    const hasSummary = Boolean(!busy && current?.finished_at && $('log-filter').value === 'all' && !$('log-search').value.trim());

    if (!rows.length && !hasSummary) {
      box.innerHTML = `<div class="empty">${escapeHTML(taskRows.size ? t('No tasks match this filter.') : t('Each task gets one row here. Its status and result update in place as it runs.'))}</div>`;
      $('event-count').textContent = t('{0} TASKS', taskRows.size);
      return;
    }

    if (forceRebuild || box.querySelector('.empty')) {
      const frag = document.createDocumentFragment();
      for (const r of rows) frag.append(buildConsoleRowElement(r));
      if (hasSummary) {
        const sumEl = buildConsoleSummaryElement(current);
        if (sumEl) frag.append(sumEl);
      }
      box.replaceChildren(frag);
    } else {
      const visibleIds = new Set(rows.map(r => r.id));
      for (const el of [...box.querySelectorAll('.console-row')]) {
        if (!visibleIds.has(el.dataset.task)) el.remove();
      }
      const existingSummary = box.querySelector('#console-summary-report');
      if (existingSummary) existingSummary.remove();
      for (const r of rows) {
        const nextEl = buildConsoleRowElement(r);
        const existing = box.querySelector(`.console-row[data-task="${CSS.escape(r.id)}"]`);
        if (existing) existing.replaceWith(nextEl);
        else box.append(nextEl);
      }
      if (hasSummary) {
        const sumEl = buildConsoleSummaryElement(current);
        if (sumEl) box.append(sumEl);
      }
    }
    if (stick) box.scrollTop = box.scrollHeight;
    $('event-count').textContent = t('{0} TASKS', taskRows.size);
  }

  function summaryCounts(total, warn, changes) {
    const box = $('sum-exec-sub');
    if (total !== undefined) box.dataset.n = JSON.stringify([total, warn, changes]);
    const [a, b, c] = JSON.parse(box.dataset.n || '[0,0,0]');
    box.textContent = t('Tasks: {0} · warnings: {1} · changes: {2}', a, b, c);
  }

  function updateCounts(progressPct) {
    const done = [...taskRows.values()].filter(r => r.status !== 'running' && !r.id.startsWith('health-') && !r.id.startsWith('post-health-') && r.id !== 'report');
    if (busy) {
      const pct = Number.isFinite(progressPct) ? progressPct : Math.min(96, (done.length / 24) * 100);
      const runningLabel = tr([...taskRows.values()].reverse().find(r => r.status === 'running')?.label) || t('Working');
      showProgress(pct, runningLabel);
    }
    summaryCounts(done.length, done.filter(r => ['warning', 'failed'].includes(r.status)).length, current?.changes?.length || 0);
  }

  function liveFeed(r) {
    const text = r.status === 'running'
      ? t('{0} — running…', tr(r.label))
      : t('{0} — {1}: {2}', tr(r.label), t(STATUS_WORD[r.status] || r.status), tr(r.detail || ''));
    $('live-text').textContent = text;
    $('live-line').dataset.state = r.status;
  }

  function showAutomations(choices) {
    const on = Object.entries(choices || {}).filter(([k, v]) => v && AUTOMATION_NAMES[k]).map(([k]) => t(AUTOMATION_NAMES[k]));
    $('live-automations').innerHTML = on.length
      ? `<span class="la-label">${escapeHTML(busy ? t('Running with:') : t('Automations ready:'))}</span>` + on.map(n => `<span class="chip">${escapeHTML(n)}</span>`).join('')
      : `<span class="la-label">${escapeHTML(t('Mode: Read-only preflight'))}</span>`;
  }

  function addEvent(evt) {
    if (!evt || typeof evt !== 'object' || !evt.task_id) return;
    const existing = taskRows.get(evt.task_id);
    const started = existing?.started || (evt.timestamp_utc || '').slice(11, 19) || '--:--:--';
    taskRows.set(evt.task_id, {
      id: evt.task_id,
      label: evt.task_label || evt.task_id,
      status: evt.status,
      detail: evt.detail,
      elapsed: evt.elapsed_ms,
      started
    });
    if (busy) liveFeed(taskRows.get(evt.task_id));
    renderConsole(false);
    updateCounts(evt.progress_pct);
  }

  function addManual(evt) {
    addEvent({
      task_id: 'native-' + Date.now(),
      timestamp_utc: evt.at || new Date().toISOString(),
      task_label: evt.label || 'Native operation',
      status: evt.status || 'passed',
      detail: 'Action recorded in local settings history',
      elapsed_ms: 0
    });
  }

  // ---- Interactive 4-State Preflight Grid + Inspector ----
  const CELLS = [
    ['install', 'Zoom installation'],
    ['zoom-update', 'Zoom version'],
    ['running', 'Zoom closed'],
    ['cache', 'Recoverable cache'],
    ['dns', 'Network DNS'],
    ['secure', 'HTTPS / TLS'],
    ['tls-issuer', 'TLS certificate'],
    ['clock-skew', 'System clock'],
    ['media-udp', 'UDP media path'],
    ['latency', 'Latency to Zoom'],
    ['jitter', 'Connection stability'],
    ['bandwidth', 'Download speed'],
    ['os-support', 'OS compatibility'],
    ['memory', 'Available memory'],
    ['storage', 'Storage space'],
    ['power', 'Battery / power'],
    ['temp-write', 'Temporary storage'],
    ['recording-space', 'Recording headroom'],
    ['ram-target', 'RAM guidance'],
    ['cpu-target', 'Processor guidance']
  ];

  function checkVisualState(c) {
    if (!c) return 'pending';
    if (c.status === 'pass') return 'pass';
    if (c.status === 'warn') return 'warn';
    if (c.status === 'info') return 'info';
    return 'fail';
  }

  function onCheck(check) {
    if (!check?.id) return;
    checks.set(check.id, check);
    setChecks();
    if (selectedCheckId === check.id) renderInspector();
  }

  function setChecks() {
    $('preflight-checks').innerHTML = CELLS.map(([key, title]) => {
      const c = checks.get(key);
      const st = checkVisualState(c);
      const word = t(st === 'pending' ? 'Queued' : st === 'pass' ? 'Passed' : st === 'warn' ? 'Warning' : st === 'info' ? 'Advisory' : 'Failed');
      const sel = selectedCheckId === key ? ' selected' : '';
      return `<button type="button" class="check-row ${st}${sel}" data-check="${key}" aria-pressed="${selectedCheckId === key}">`
        + `<svg class="ci"><use href="#i-${key}"/></svg>`
        + `<span class="cname">${escapeHTML(t(title))}</span>`
        + `<svg class="cstat" role="img" aria-label="${escapeHTML(word)}"><use href="#st-${st}"/></svg></button>`;
    }).join('');
  }

  function contextualActionForCheck(key, c) {
    if (!c || c.status === 'pass') return null;
    if (key === 'install') return { label: 'Download Zoom', actionType: 'link', actionTarget: 'zoom' };
    if (key === 'zoom-update' && !browserMode) return { label: 'Prepare update', actionType: 'update' };
    if (key === 'tls-issuer' || key === 'media-udp' || key === 'secure') return { label: 'Zoom Status', actionType: 'link', actionTarget: 'status' };
    if (key === 'dns' && !browserMode) return { label: 'Run Safe Recovery', actionType: 'profile', actionTarget: 'standard' };
    return null;
  }

  function renderInspector() {
    const box = $('check-inspector');
    if (!selectedCheckId) { box.hidden = true; return; }
    const cell = CELLS.find(([k]) => k === selectedCheckId);
    const c = checks.get(selectedCheckId);
    const st = checkVisualState(c);
    const word = t(st === 'pending' ? 'Queued' : st === 'pass' ? 'Passed' : st === 'warn' ? 'Warning' : st === 'info' ? 'Advisory' : 'Failed');
    const act = contextualActionForCheck(selectedCheckId, c);
    box.hidden = false;
    box.innerHTML = `<div class="ci-body"><div class="ci-head"><span class="ci-title">${escapeHTML(t(cell ? cell[1] : selectedCheckId))}</span>`
      + `<span class="ci-status ${st}">${escapeHTML(word)}</span></div>`
      + `<div class="ci-detail">${escapeHTML(c ? tr(c.detail || '') : t('Run diagnostics to inspect this check.'))}</div>`
      + (c?.recommendation ? `<div class="ci-rec">${escapeHTML(tr(c.recommendation))}</div>` : '')
      + `</div><div class="ci-actions">`
      + (act ? `<button type="button" class="secondary" data-action-type="${act.actionType}" data-action-target="${act.actionTarget || ''}">${escapeHTML(t(act.label))}</button>` : '')
      + `<button type="button" class="icon-btn" id="close-inspector" aria-label="Close inspector">×</button></div>`;
  }

  // ---- Root-Cause Triage Panel ----
  function renderTriage(report) {
    const box = $('triage-panel');
    const triage = report?.triage;
    if (!triage?.primaryDiagnosis) { box.hidden = true; return; }
    box.hidden = false;
    if (window.VetoTriageRenderer?.renderTriageHtml) {
      box.innerHTML = window.VetoTriageRenderer.renderTriageHtml(triage, L);
      return;
    }
    const p = triage.primaryDiagnosis;
    const actionsHtml = (triage.actionPlan || []).map(a =>
      `<button type="button" class="secondary" data-action-type="${escapeHTML(a.actionType || '')}" data-action-target="${escapeHTML(a.actionTarget || '')}">${escapeHTML(t(a.title))}</button>`
    ).join('');
    box.innerHTML = `<div class="triage-head"><span class="triage-kicker">${escapeHTML(t('Root-Cause Triage'))}</span>`
      + `<span class="triage-conf">${escapeHTML(t('Confidence: {0}', p.confidence || 'high'))}</span></div>`
      + `<div class="triage-title ${escapeHTML(p.severity || 'ok')}">${escapeHTML(tr(p.title))}</div>`
      + `<div class="triage-summary">${escapeHTML(tr(p.summary))}</div>`
      + (triage.error1132Assessment ? `<div class="triage-1132"><strong>Error 1132:</strong> ${escapeHTML(tr(triage.error1132Assessment))}</div>` : '')
      + (actionsHtml ? `<div class="triage-actions">${actionsHtml}</div>` : '');
  }

  async function executeQuickAction(actionType, actionTarget) {
    if (!actionType) return;
    if (actionType === 'link' && api?.openLink) {
      await safeCall(() => api.openLink(actionTarget), 'Link could not be opened');
    } else if (actionType === 'copy' && current) {
      try {
        await navigator.clipboard.writeText(supportSummary(current));
        notify(t('Summary copied. Paste it into your Zoom Support request.'));
      } catch { notify(t('Clipboard permission denied. Use Export text log instead.'), true); }
    } else if (actionType === 'update' && api?.zoomUpdate) {
      await safeCall(() => api.zoomUpdate(), 'Zoom update failed');
    } else if (actionType === 'profile') {
      selectedProfile = ['quick', 'standard', 'deep'].includes(actionTarget) ? actionTarget : 'standard';
      start();
    }
  }

  // ---- Run Lifecycle ----
  function showUpdate(r) {
    if (!r?.latest) return;
    appUpdate = r;
    $('update-text').textContent = t('MiPnP+ PRO 1132 VETO {0} is available (you have {1}).', r.latest, r.current);
    $('update-bar').hidden = browserMode;
  }

  function onStart(info) {
    mode(true);
    $('run-ref').textContent = (info?.run_id || 'RUNNING').slice(0, 8).toUpperCase();
    showReadiness(null, t('Running diagnostics…'), { animate: false });
    showProgress(4, t('Starting recovery…'));
    $('report-badge').textContent = t('RUNNING');
    $('report-badge').dataset.tone = 'none';
    for (const id of ['open-pdf', 'copy-support', 'export-json', 'export-txt', 'export-ansi']) $(id).disabled = true;
  }

  function onComplete(report, redraw = false) {
    if (!report) return;
    current = report;
    mode(false);
    $('run-ref').textContent = String(report.run_id || '').slice(0, 8).toUpperCase();
    const score = report.readiness_score;
    const tone = toneFor(score);
    showReadiness(score, report.outcome, { animate: !redraw });
    showProgress(100, t('Completed · {0}', tr(report.outcome || 'Done')));
    $('progress-track').dataset.tone = tone;
    $('hero-heading').innerHTML = report.outcome === 'Ready'
      ? heading(t('Your device is ready.'), t('Verified across every check.'))
      : heading(t('Diagnostic run complete.'), t('Review findings below.'));
    $('hero-description').textContent = report.triage?.primaryDiagnosis?.summary
      ? tr(report.triage.primaryDiagnosis.summary)
      : t('Full audit log, root-cause triage, and local PDF/TXT/JSON reports have been saved.');
    $('report-outcome').textContent = `${tr(report.outcome || 'Done')} · ${score ?? '—'}/100`;
    $('report-badge').textContent = (report.outcome || 'DONE').toUpperCase();
    $('report-badge').dataset.tone = tone;
    $('report-explanation').textContent = report.triage?.error1132Assessment
      ? tr(report.triage.error1132Assessment)
      : t('Every check, repair, and verification result has been saved locally.');

    if (report.system) showSystem(report.system, report.system.platform);
    const z = report.zoom || {};
    $('sum-zoom').textContent = z.installed ? `v${z.version || '?'}` : t('Not detected');
    $('sum-zoom-sub').textContent = z.update?.status === 'update-available'
      ? t('Update {0} available', z.update.latestVersion)
      : z.update?.status === 'current' ? t('Up to date') : t('Status recorded');

    const warns = (report.checks || []).filter(c => ['warn', 'fail'].includes(c.status)).length;
    $('sum-exec').textContent = tr(report.profile || 'standard').toUpperCase();
    summaryCounts((report.tasks || []).length, warns, (report.changes || []).length);

    // Populate checks and console if loading a historical or completed run
    if (Array.isArray(report.checks)) {
      checks.clear();
      for (const c of report.checks) if (c?.id) checks.set(c.id, c);
    }
    if (!redraw && Array.isArray(report.tasks) && report.tasks.length && !taskRows.size) {
      for (const row of report.tasks) {
        taskRows.set(row.id, {
          id: row.id,
          label: row.label,
          status: row.status,
          detail: row.detail,
          elapsed: row.elapsed_ms,
          started: (row.started_at || '').slice(11, 19) || '--:--:--'
        });
      }
    }
    renderConsole(true);

    renderTriage(report);

    const issues = (report.checks || []).filter(c => ['warn', 'fail'].includes(c.status));
    const findingsEl = $('summary-findings');
    if (issues.length || (report.deferred || []).length) {
      findingsEl.hidden = false;
      findingsEl.innerHTML = [
        ...issues.map(c => `<div class="finding-item"><strong>${escapeHTML(tr(c.name))}:</strong> <span>${escapeHTML(tr(c.detail))}</span></div>`),
        ...(report.deferred || []).map(d => `<div class="finding-item"><strong>${escapeHTML(t('Deferred'))}:</strong> <span>${escapeHTML(tr(d))}</span></div>`)
      ].join('');
    } else findingsEl.hidden = true;

    for (const id of ['open-pdf', 'copy-support', 'export-json', 'export-txt', 'export-ansi']) $(id).disabled = false;
    setChecks();
    renderInspector();
    if (!redraw) { loadBackups(); loadHistory(); }
  }

  // ---- Run History & Trend Sparkline ----
  async function loadHistory() {
    if (!api?.list) return;
    const items = await safeCall(() => api.list(), 'Could not load run history');
    if (Array.isArray(items)) {
      historyItems = items;
      renderHistory();
    }
  }

  function renderHistory() {
    const trendEl = $('history-trend');
    const listEl = $('history-list');
    if (!historyItems.length) {
      trendEl.innerHTML = `<span class="hint">${escapeHTML(t('Score trend will appear after your first completed run.'))}</span>`;
      listEl.innerHTML = `<span class="hint">${escapeHTML(t('No previous runs recorded yet.'))}</span>`;
      return;
    }

    // Build readiness sparkline (oldest -> newest, max 12 runs)
    const pts = historyItems.slice(0, 12).reverse().filter(x => Number.isFinite(x.readiness_score));
    if (pts.length >= 2) {
      const w = 340, h = 48, pad = 6;
      const coords = pts.map((p, i) => {
        const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
        const y = h - pad - ((Math.max(0, Math.min(100, p.readiness_score)) / 100) * (h - pad * 2));
        return [x.toFixed(1), y.toFixed(1), p.readiness_score];
      });
      const poly = coords.map(([x, y]) => `${x},${y}`).join(' ');
      const dots = coords.map(([x, y, s]) => `<circle cx="${x}" cy="${y}" r="3" fill="${s >= 100 ? 'var(--pass)' : s >= 75 ? 'var(--warn)' : 'var(--fail)'}"/>`).join('');
      trendEl.innerHTML = `<div class="micro-label" style="margin-bottom:6px">${escapeHTML(t('READINESS TREND ({0} RUNS)', pts.length))}</div>`
        + `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Readiness score trend"><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${poly}"/>${dots}</svg>`;
    } else {
      trendEl.innerHTML = `<div class="micro-label">${escapeHTML(t('LATEST SCORE: {0}/100', pts[0]?.readiness_score ?? '—'))}</div>`;
    }

    listEl.innerHTML = historyItems.slice(0, 20).map(item => {
      const tone = toneFor(item.readiness_score);
      const active = current?.run_id === item.id ? ' active' : '';
      const when = item.started_at ? new Date(item.started_at).toLocaleString(L.code) : '';
      return `<button type="button" class="history-row${active}" data-run-id="${escapeHTML(item.id)}">`
        + `<div class="hr-meta"><span class="hr-title">${escapeHTML(tr(item.outcome || 'Incomplete'))} · ${escapeHTML(String(item.profile || 'standard').toUpperCase())}</span>`
        + `<span class="hr-sub">${escapeHTML(when)} · ${escapeHTML(item.id.slice(0, 8))}</span></div>`
        + `<span class="hr-score ${tone}">${item.readiness_score ?? '—'}</span></button>`;
    }).join('');
  }

  async function inspectHistoricalRun(id) {
    if (!api?.detail) return;
    const detail = await safeCall(() => api.detail(id), 'Could not load historical report');
    if (!detail) return;
    taskRows.clear();
    onComplete(detail, false);
    $('history-drawer').hidden = true;
    notify(t('Loaded report {0}.', id.slice(0, 8)));
  }

  // ---- Pre-run Profile & Options Dialog ----
  const RUN_OPTIONS = {
    closeZoom: ['run-close', 'closeZoomFirst'],
    endMeeting: ['run-end-meeting', '__never_default__'],
    updates: ['run-updates', 'automaticZoomUpdates'],
    cache: ['run-cache', 'automaticSafeMaintenance'],
    deep: ['run-deep', 'advancedResetEnabled'],
    devices: ['run-devices', 'autoDeviceTest'],
    launch: ['run-launch', 'startZoomAfterCare']
  };

  function applyProfileToDialog(profileName) {
    selectedProfile = PROFILE_PRESETS[profileName] ? profileName : 'standard';
    const preset = PROFILE_PRESETS[selectedProfile];
    for (const [k, [id]] of Object.entries(RUN_OPTIONS)) {
      $(id).checked = Boolean(preset[k]);
    }
    for (const btn of document.querySelectorAll('.profile-card')) {
      btn.classList.toggle('active', btn.dataset.profile === selectedProfile);
    }
  }

  async function askRunOptions() {
    const dlg = $('run-dialog');
    const initialProfile = prefs.recoveryProfile || 'deep';
    applyProfileToDialog(initialProfile);
    // Always reflect saved automation defaults so the user can review and untick anything before starting.
    for (const [, [id, key]] of Object.entries(RUN_OPTIONS)) {
      if (key !== '__never_default__' && typeof prefs[key] === 'boolean') $(id).checked = prefs[key];
    }
    const m = await (api.meetingStatus ? api.meetingStatus().catch(() => null) : null);
    const inMeeting = !!m?.inMeeting;
    $('meeting-warning').hidden = !inMeeting;
    $('end-meeting-row').hidden = !inMeeting;
    return new Promise(resolve => {
      const done = () => {
        dlg.removeEventListener('close', done);
        if (dlg.returnValue !== 'start') return resolve(null);
        const out = { profile: selectedProfile };
        for (const [k, [id]] of Object.entries(RUN_OPTIONS)) out[k] = $(id).checked;
        resolve(out);
      };
      dlg.returnValue = '';
      dlg.addEventListener('close', done);
      dlg.showModal();
      $('run-confirm').focus();
    });
  }

  async function start() {
    if (!api || busy || starting) return;
    starting = true;
    try {
      const consent = await askRunOptions();
      if (!consent) return;
      runChoices = consent;
      selectedCheckId = null;
      taskRows.clear();
      checks.clear();
      setChecks();
      renderInspector();
      renderConsole(true);
      onStart({ run_id: 'starting' });
      showAutomations(consent || {});
      if (consent?.devices && window.MiDeviceAutoTest) {
        await runAutomatedDevices({ showPreview: false, logToConsole: true });
      }
      const result = await safeCall(() => api.start(consent), 'Recovery run failed');
      if (result) onComplete(result);
      else mode(false);
      const s = await safeCall(() => api.settings(), 'Settings unavailable');
      if (s) { prefs = s; populatePreferences(); renderSavedDeviceCards(prefs.deviceTests); }
      showAutomations(defaultChoices());
    } finally {
      starting = false;
    }
  }

  function defaultChoices() {
    const o = {};
    for (const [k, [, key]] of Object.entries(RUN_OPTIONS)) {
      if (key !== '__never_default__') o[k] = prefs[key] === true;
    }
    return o;
  }

  // ---- Copy for Zoom Support ----
  function supportSummary(r) {
    const R = prefs.reportsInEnglish ? EN : L;
    const rt = (s, ...a) => R.t(s, ...a);
    const rr = s => R.tr(s);
    const lines = [
      rt('MiPnP+ PRO 1132 VETO diagnostic summary (for Zoom Support)'),
      rt('Run: {0} · {1}', r.run_id, r.finished_at || r.started_at),
      rt('Result: {0} · readiness {1}/100', rr(r.outcome), r.readiness_score ?? 'n/a'),
      rt('System: {0} · {1}', r.system?.os || rt('unknown'), rr(r.system?.processor || r.system?.arch || '')),
      rt('Zoom: {0} · update {1}', r.zoom?.installed ? rt('installed v{0}', r.zoom.version || '?') : rt('not detected'), rr(r.zoom?.update?.status || 'not checked')),
      rt('Network to Zoom: latency {0} ms · jitter {1} ms · download {2} Mbps', r.network_quality?.latency_ms ?? 'n/a', r.network_quality?.jitter_ms ?? 'n/a', r.network_quality?.download_mbps ?? 'n/a')
    ];
    if (r.triage?.primaryDiagnosis) {
      lines.push(rt('Primary diagnosis: {0}', rr(r.triage.primaryDiagnosis.title)));
    }
    const d = r.device_tests || {}, dev = { camera: 'camera', mic: 'microphone', speaker: 'speaker' };
    lines.push(rt('Devices: {0}', ['camera', 'mic', 'speaker'].map(k => rt('{0} {1}', rt(dev[k]), rt(d[k] ? (d[k].status === 'pass' ? 'OK' : 'problem') : 'not tested'))).join(' · ')));
    const issues = (r.checks || []).filter(c => ['warn', 'fail'].includes(c.status));
    lines.push(issues.length ? rt('Items needing attention:') : rt('No failed checks.'));
    for (const c of issues) lines.push(`- ${rr(c.name)}: ${rr(c.detail)}`);
    lines.push(rt('Error 1132 note: this report covers the device only; account restrictions can only be reviewed by Zoom.'));
    return lines.join('\n');
  }

  async function confirmWithinApp(title, detail) {
    const modal = $('consent-dialog');
    $('consent-title').textContent = t(title);
    $('consent-description').textContent = t(detail);
    $('consent-checkbox').checked = false;
    return new Promise(resolve => {
      const accept = () => {
        if ($('consent-checkbox').checked) close(true);
        else notify(t('Tick the authorisation checkbox before continuing.'));
      };
      const decline = () => close(false);
      const close = decision => {
        modal.close();
        $('consent-accept').removeEventListener('click', accept);
        $('consent-decline').removeEventListener('click', decline);
        resolve(decision);
      };
      $('consent-accept').addEventListener('click', accept);
      $('consent-decline').addEventListener('click', decline);
      modal.showModal();
    });
  }

  // ---- Preferences & Snapshots ----
  const preferenceKeys = {
    'pref-devices': 'autoDeviceTest',
    'pref-close': 'closeZoomFirst',
    'pref-updates': 'automaticZoomUpdates',
    'pref-cache': 'automaticSafeMaintenance',
    'pref-deep': 'advancedResetEnabled',
    'pref-launch': 'startZoomAfterCare',
    'pref-autostart': 'diagnosticsAtLaunch',
    'pref-background': 'backgroundMonitoring',
    'pref-tray': 'minimizeToTray',
    'pref-reduced': 'reduceMotion',
    'pref-report-en': 'reportsInEnglish'
  };

  function populatePreferences() {
    applyTheme(prefs.theme || 'system');
    if (!busy) setTimeout(() => showAutomations(defaultChoices()), 0);
    for (const [id, key] of Object.entries(preferenceKeys)) {
      if ($(id)) $(id).checked = !!prefs[key];
    }
    document.body.classList.toggle('reduced-motion', softwareRendering || !!prefs.reduceMotion);
    const sel = $('pref-language');
    sel.innerHTML = I18N.LANGS.map(l =>
      `<option value="${l.code}"${l.code === L.code ? ' selected' : ''}>${escapeHTML(l.name)}${l.code === L.code ? '' : ' · ' + escapeHTML(t(l.english))}</option>`
    ).join('');
    if (browserMode) {
      for (const id of Object.keys(preferenceKeys)) {
        if (!['pref-reduced', 'pref-report-en'].includes(id) && $(id)) $(id).disabled = true;
      }
    }
  }

  async function savePreference(id, checked) {
    if (browserMode && !['pref-reduced', 'pref-report-en'].includes(id)) {
      notify(t('Native application required for system permissions.'));
      populatePreferences();
      return;
    }
    const key = preferenceKeys[id];
    if (!key) return;
    const settings = { [key]: checked };
    if (id === 'pref-cache') settings.maintenanceConsent = checked;
    const result = await safeCall(() => api.saveSettings(settings), 'Setting could not be saved');
    if (result) {
      prefs = result;
      populatePreferences();
      notify(t(id === 'pref-report-en' ? 'Report language updated. It applies to the next report.' : 'Default updated. You can still change it in the start prompt.'));
    } else populatePreferences();
  }

  async function loadBackups() {
    if (!api) return;
    const s = await safeCall(() => api.settings(), 'Unable to load recovery snapshots');
    if (!s) return;
    backups = s.backups || [];
    renderBackups();
  }

  function renderBackups() {
    $('backups').innerHTML = backups.length
      ? backups.slice().reverse().map(b =>
        `<div class="backup-entry"><span>${escapeHTML(tr(b.label))} · ${escapeHTML(new Date(b.at).toLocaleString(L.code))}<br><small>${escapeHTML(b.id.slice(0, 8))}</small></span>`
        + `<button data-restore="${escapeHTML(b.id)}">${escapeHTML(t('Restore'))}</button></div>`
      ).join('')
      : escapeHTML(t('No snapshots available. Approved repairs create backups before changing data.'));
  }

  async function restore(id) {
    if (browserMode) return notify(t('Restore requires the native desktop app.'), true);
    if (!await confirmWithinApp('Restore recovery snapshot', 'Zoom must be closed. Existing newer files are never overwritten.')) return;
    const data = await safeCall(() => api.restore(id), 'Snapshot restoration failed');
    if (data?.ok) {
      notify(t('Snapshot restored; rerun the complete workflow for independent verification.'));
      loadBackups();
    }
  }

  // ---- Local Media Device Tests (Automated + Manual) ----
  let autoDeviceBusy = false;
  function setDevice(id, on) { $(id).classList.toggle('active', on); $(id).setAttribute('aria-pressed', String(on)); }

  function setDeviceCard(device, state, detail) {
    const card = document.querySelector(`.device-card[data-dev="${device}"]`);
    const stEl = $(`dc-state-${device}`);
    const detEl = $(`dc-detail-${device}`);
    if (!card || !stEl || !detEl) return;
    const norm = state === 'needs-confirm' ? 'warn' : state;
    if (norm) card.dataset.state = norm;
    else card.removeAttribute('data-state');
    const labels = { running: 'TESTING…', pass: 'PASS', warn: 'CONFIRM', fail: 'ISSUE' };
    stEl.textContent = t(labels[norm] || 'NOT TESTED');
    if (detail) detEl.textContent = tr(detail);
  }

  function renderSavedDeviceCards(saved) {
    if (!saved || typeof saved !== 'object') return;
    for (const dev of ['camera', 'mic', 'speaker']) {
      if (saved[dev]) setDeviceCard(dev, saved[dev].status, saved[dev].detail);
    }
  }

  async function recordDevice(device, status, detail) {
    setDeviceCard(device, status === 'needs-confirm' ? 'warn' : status, detail);
    if (!api?.recordDeviceTest) return null;
    const saved = await safeCall(async () => {
      let timer;
      try {
        return await Promise.race([
          api.recordDeviceTest(device, status, detail),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Device save timed out')), 3000); })
        ]);
      } finally { clearTimeout(timer); }
    }, 'Device test result could not be saved');
    if (saved) prefs.deviceTests = saved;
    return saved;
  }

  function stopMedia() {
    if (media.mic) {
      const pct = Math.round(Math.min(100, media.peak * 400));
      recordDevice('mic', pct >= 3 ? 'pass' : 'fail', pct >= 3 ? EN.t('Peak level {0}%.', pct) : 'No sound detected from the microphone.');
      media.peak = 0;
    }
    for (const x of [media.camera, media.mic]) if (x) x.getTracks().forEach(y => y.stop());
    media.camera = null;
    media.mic = null;
    if (media.ctx) { media.ctx.close().catch(() => {}); media.ctx = null; }
    if (media.raf) cancelAnimationFrame(media.raf);
    media.raf = null;
    $('camera-preview').srcObject = null;
    $('camera-preview').hidden = true;
    $('mic-value').style.width = '0%';
    $('media-message').textContent = t('Media devices are closed.');
    setDevice('test-camera', false);
    setDevice('test-mic', false);
  }

  async function runAutomatedDevices({ showPreview = true, logToConsole = false } = {}) {
    if (autoDeviceBusy || !window.MiDeviceAutoTest) return null;
    stopMedia();
    autoDeviceBusy = true;
    const btn = $('test-all-devices');
    const lbl = $('test-all-label');
    if (btn) { btn.disabled = true; btn.classList.add('running'); }
    if (lbl) lbl.textContent = t('Testing devices…');
    $('speaker-confirm').hidden = true;
    const startedAt = Date.now();

    for (const dev of ['camera', 'mic', 'speaker']) setDeviceCard(dev, 'running', t('Queued…'));
    if (logToConsole) {
      addEvent({
        task_id: 'auto-device-test',
        timestamp_utc: new Date().toISOString(),
        task_label: 'Automated camera, mic & speaker check',
        status: 'running',
        detail: 'Checking camera frame, microphone signal, and speaker loopback…',
        elapsed_ms: 0
      });
    }

    try {
      const result = await window.MiDeviceAutoTest.runAutomatedDeviceTest({
        previewEl: showPreview ? $('camera-preview') : null,
        onLevel: pct => { $('mic-value').style.width = Math.min(100, pct) + '%'; },
        onProgress: evt => {
          $('media-message').textContent = tr(evt.detail);
          if (evt.device) setDeviceCard(evt.device, evt.state, evt.detail);
          if (logToConsole && evt.stage !== 'done') {
            addEvent({
              task_id: 'auto-device-test',
              timestamp_utc: new Date().toISOString(),
              task_label: 'Automated camera, mic & speaker check',
              status: 'running',
              detail: evt.detail,
              elapsed_ms: Date.now() - startedAt
            });
          }
        }
      });

      await recordDevice('camera', result.camera.status === 'pass' ? 'pass' : 'fail', result.camera.detail);
      await recordDevice('mic', result.mic.status === 'pass' ? 'pass' : 'fail', result.mic.detail);
      if (result.speaker.status === 'pass' || result.speaker.status === 'fail') {
        await recordDevice('speaker', result.speaker.status, result.speaker.detail);
      } else {
        await recordDevice('speaker', 'needs-confirm', result.speaker.detail);
        $('speaker-confirm').hidden = false;
      }

      $('media-message').textContent = tr(result.summary);
      if (logToConsole) {
        const hasFail = [result.camera, result.mic, result.speaker].some(x => x.status === 'fail');
        const hasWarn = result.speaker.status === 'needs-confirm';
        addEvent({
          task_id: 'auto-device-test',
          timestamp_utc: new Date().toISOString(),
          task_label: 'Automated camera, mic & speaker check',
          status: hasFail ? 'warning' : hasWarn ? 'warning' : 'passed',
          detail: result.summary,
          elapsed_ms: Date.now() - startedAt
        });
      } else {
        notify(tr(result.summary), [result.camera, result.mic, result.speaker].some(x => x.status === 'fail'));
      }
      return result;
    } catch (e) {
      const msg = e?.message || String(e);
      $('media-message').textContent = t('Automated device check failed: {0}', msg);
      if (logToConsole) {
        addEvent({
          task_id: 'auto-device-test',
          timestamp_utc: new Date().toISOString(),
          task_label: 'Automated camera, mic & speaker check',
          status: 'warning',
          detail: msg,
          elapsed_ms: Date.now() - startedAt
        });
      } else notify(t('Automated device check failed: {0}', msg), true);
      return null;
    } finally {
      autoDeviceBusy = false;
      $('mic-value').style.width = '0%';
      if (btn) { btn.disabled = false; btn.classList.remove('running'); }
      if (lbl) lbl.textContent = t('Run Automated Device Test');
    }
  }

  async function camera() {
    if (autoDeviceBusy) return;
    if (media.camera) { stopMedia(); return; }
    try {
      media.camera = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      $('camera-preview').hidden = false;
      $('camera-preview').srcObject = media.camera;
      $('media-message').textContent = t('Camera preview active locally. Press the camera again to stop.');
      setDevice('test-camera', true);
      const st = media.camera.getVideoTracks()[0]?.getSettings?.() || {};
      recordDevice('camera', 'pass', st.width ? EN.t('{0}x{1} video received.', st.width, st.height) : 'Video received.');
    } catch (e) {
      notify(t('Camera permission or test failure: {0}', e.message), true);
      recordDevice('camera', 'fail', EN.t('Camera unavailable: {0}', e.name || e.message));
    }
  }

  async function microphone() {
    if (autoDeviceBusy) return;
    if (media.mic) { stopMedia(); return; }
    try {
      media.mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      media.ctx = ctx;
      ctx.createMediaStreamSource(media.mic).connect(analyser);
      const arr = new Uint8Array(analyser.fftSize);
      const frame = () => {
        if (!media.mic) return;
        analyser.getByteTimeDomainData(arr);
        const p = Math.sqrt(arr.reduce((a, x) => a + ((x - 128) / 128) ** 2, 0) / arr.length);
        media.peak = Math.max(media.peak, p);
        $('mic-value').style.width = Math.min(100, p * 400) + '%';
        media.raf = requestAnimationFrame(frame);
      };
      frame();
      $('media-message').textContent = t('Microphone level test active locally. Press the microphone again to stop.');
      setDevice('test-mic', true);
    } catch (e) {
      notify(t('Microphone permission or test failure: {0}', e.message), true);
      recordDevice('mic', 'fail', EN.t('Microphone unavailable: {0}', e.name || e.message));
    }
  }

  async function speaker() {
    if (autoDeviceBusy) return;
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = 510;
      gain.gain.value = 0.035;
      osc.connect(gain);
      gain.connect(ctx.destination);
      setDevice('test-speaker', true);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
      osc.onended = () => {
        ctx.close();
        setDevice('test-speaker', false);
        $('speaker-confirm').hidden = false;
      };
    } catch (e) {
      notify(t('Audio test unavailable: {0}', e.message), true);
      setDevice('test-speaker', false);
    }
  }

  // ---- Init & Event Wiring ----
  async function init() {
    setChecks();
    summaryCounts(0, 0, 0);

    $('log-search').addEventListener('input', () => renderConsole(true));
    $('log-filter').addEventListener('change', () => renderConsole(true));
    $('copy-console').addEventListener('click', async () => {
      const taskText = [...taskRows.values()].map(r => `${r.started} [${t(STATUS_WORD[r.status] || r.status)}] ${tr(r.label)}: ${tr(r.detail)}`).join('\n');
      const sumText = current?.finished_at ? '\n\n' + supportSummary(current) : '';
      try { await navigator.clipboard.writeText(taskText + sumText); notify(t('Console copied to clipboard.')); }
      catch { notify(t('Clipboard permission denied. Use report export.'), true); }
    });

    $('run-button').addEventListener('click', start);
    $('stop-button').addEventListener('click', () => safeCall(() => api.cancel(), 'Stop could not be requested'));

    // Preflight interactive check inspector
    $('preflight-checks').addEventListener('click', e => {
      const btn = e.target.closest('[data-check]');
      if (!btn) return;
      selectedCheckId = selectedCheckId === btn.dataset.check ? null : btn.dataset.check;
      setChecks();
      renderInspector();
    });
    $('check-inspector').addEventListener('click', e => {
      if (e.target.closest('#close-inspector')) { selectedCheckId = null; setChecks(); renderInspector(); return; }
      const act = e.target.closest('[data-action-type]');
      if (act) executeQuickAction(act.dataset.actionType, act.dataset.actionTarget);
    });
    $('triage-panel').addEventListener('click', e => {
      const act = e.target.closest('[data-action-type]');
      if (act) executeQuickAction(act.dataset.actionType, act.dataset.actionTarget);
    });

    // Recovery profile cards inside run-dialog
    for (const btn of document.querySelectorAll('.profile-card')) {
      btn.addEventListener('click', () => applyProfileToDialog(btn.dataset.profile));
    }

    // Tabbed Advanced Workspace
    for (const tab of document.querySelectorAll('.tab-btn')) {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        for (const b of document.querySelectorAll('.tab-btn')) {
          const active = b.dataset.tab === target;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        }
        for (const pane of document.querySelectorAll('.tab-pane')) {
          const active = pane.id === `tab-${target}`;
          pane.classList.toggle('active', active);
          pane.hidden = !active;
        }
      });
    }

    // Settings & History drawers + Escape / outside-click close
    $('settings-button').addEventListener('click', e => {
      e.stopPropagation();
      $('history-drawer').hidden = true;
      $('settings-drawer').hidden = !$('settings-drawer').hidden;
    });
    $('close-settings').addEventListener('click', () => { $('settings-drawer').hidden = true; });
    $('open-advanced-controls')?.addEventListener('click', () => {
      $('settings-drawer').hidden = true;
      const adv = $('advanced-details');
      if (!adv) return;
      adv.open = true;
      adv.classList.remove('focus-flash');
      void adv.offsetWidth;
      adv.classList.add('focus-flash');
      setTimeout(() => adv.classList.remove('focus-flash'), 1600);
      const reduce = document.body.classList.contains('reduced-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      adv.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      adv.querySelector('summary')?.focus({ preventScroll: true });
    });
    $('history-button').addEventListener('click', e => {
      e.stopPropagation();
      $('settings-drawer').hidden = true;
      $('history-drawer').hidden = !$('history-drawer').hidden;
      if (!$('history-drawer').hidden) loadHistory();
    });
    $('close-history').addEventListener('click', () => { $('history-drawer').hidden = true; });
    $('history-list').addEventListener('click', e => {
      const row = e.target.closest('[data-run-id]');
      if (row) inspectHistoricalRun(row.dataset.runId);
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        $('settings-drawer').hidden = true;
        $('history-drawer').hidden = true;
      }
    });
    document.addEventListener('click', e => {
      if (!$('settings-drawer').hidden && !$('settings-drawer').contains(e.target) && !$('settings-button').contains(e.target)) {
        $('settings-drawer').hidden = true;
      }
      if (!$('history-drawer').hidden && !$('history-drawer').contains(e.target) && !$('history-button').contains(e.target)) {
        $('history-drawer').hidden = true;
      }
    });

    $('pref-theme').addEventListener('change', async e => {
      const requested = e.target.value;
      applyTheme(requested);
      if (api) {
        const saved = await safeCall(() => api.saveSettings({ theme: requested }), 'Appearance setting could not be saved');
        if (saved) prefs = saved;
        else applyTheme(prefs.theme || 'system');
      } else prefs.theme = requested;
    });

    $('pref-language').addEventListener('change', async e => {
      const code = e.target.value;
      await applyLanguage(code);
      await saveLanguage(code);
    });

    // Guides & Policies modal (User Guide, Pre-Launch Install Guide, Privacy, Terms, Security)
    const DOC_TITLES = {
      guide: 'User Guide',
      prelaunch: 'Pre-Launch Install Guide',
      privacy: 'Privacy Policy',
      terms: 'Terms of Use',
      security: 'Security Policy'
    };
    function openDocModal(tabKey = 'guide') {
      const key = DOC_TITLES[tabKey] ? tabKey : 'guide';
      if ($('docs-heading')) $('docs-heading').textContent = t(DOC_TITLES[key]);
      for (const b of document.querySelectorAll('.doc-tab')) {
        const active = b.dataset.docTab === key;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      }
      for (const pane of document.querySelectorAll('.doc-pane')) {
        const active = pane.id === `doc-pane-${key}`;
        pane.classList.toggle('active', active);
        pane.hidden = !active;
      }
      const dlg = $('docs-dialog');
      if (dlg && !dlg.open) dlg.showModal();
    }
    for (const link of document.querySelectorAll('[data-doc]')) {
      link.addEventListener('click', () => openDocModal(link.dataset.doc));
    }
    for (const tab of document.querySelectorAll('.doc-tab')) {
      tab.addEventListener('click', () => openDocModal(tab.dataset.docTab));
    }
    if ($('docs-close')) $('docs-close').addEventListener('click', () => $('docs-dialog').close());
    if ($('docs-done')) $('docs-done').addEventListener('click', () => $('docs-dialog').close());

    $('help-button').addEventListener('click', () => $('help-dialog').showModal());
    $('help-close').addEventListener('click', () => $('help-dialog').close());
    if ($('help-prelaunch')) $('help-prelaunch').addEventListener('click', () => { $('help-dialog').close(); openDocModal('prelaunch'); });
    $('help-update').addEventListener('click', async () => {
      if (!api?.checkAppUpdate) return;
      const r = await safeCall(() => api.checkAppUpdate(), 'Update check failed');
      if (!r) return;
      if (r.status === 'available') showUpdate(r);
      else notify(r.status === 'current' ? t('MiPnP+ PRO 1132 VETO {0} is up to date.', r.current) : r.status === 'not-configured' ? t('Update checks are not configured for this build yet.') : t('Could not check for updates right now.'));
    });
    $('help-1132').addEventListener('click', () => api && safeCall(() => api.openLink('error1132'), 'Link could not be opened'));
    $('help-support').addEventListener('click', () => api && safeCall(() => api.openLink('support'), 'Link could not be opened'));

    for (const id of Object.keys(preferenceKeys)) {
      if ($(id)) $(id).addEventListener('change', e => savePreference(id, e.target.checked));
    }

    $('open-pdf').addEventListener('click', () => current && safeCall(() => api.openReport(current.run_id, 'pdf')));
    $('export-json').addEventListener('click', () => current && safeCall(() => api.export(current.run_id, 'json')));
    $('export-txt').addEventListener('click', () => current && safeCall(() => api.export(current.run_id, 'txt')));
    $('export-ansi').addEventListener('click', () => current && safeCall(() => api.export(current.run_id, 'ansi')));
    $('copy-support').addEventListener('click', () => executeQuickAction('copy', 'support'));
    $('speaker-yes').addEventListener('click', () => { $('speaker-confirm').hidden = true; recordDevice('speaker', 'pass', 'Test tone heard.'); notify(t('Speaker test saved.')); });
    $('speaker-no').addEventListener('click', () => { $('speaker-confirm').hidden = true; recordDevice('speaker', 'fail', 'Test tone not heard.'); notify(t('Speaker problem saved. Check output device and volume.'), true); });
    $('update-open').addEventListener('click', () => safeCall(() => api.openAppUpdate(), 'Update page could not be opened'));
    $('update-dismiss').addEventListener('click', () => { $('update-bar').hidden = true; });
    $('backups').addEventListener('click', e => { const btn = e.target.closest('[data-restore]'); if (btn) restore(btn.dataset.restore); });
    $('open-extension').addEventListener('click', () => {
      if (browserMode || !api?.openExtensionFolder) return notify(t('The bundled extension is opened from the desktop app.'));
      safeCall(() => api.openExtensionFolder(), 'Extension folder could not be opened');
    });
    if ($('test-all-devices')) $('test-all-devices').addEventListener('click', () => runAutomatedDevices({ showPreview: true, logToConsole: false }));
    $('test-camera').addEventListener('click', camera);
    $('test-mic').addEventListener('click', microphone);
    $('test-speaker').addEventListener('click', speaker);
    window.addEventListener('beforeunload', stopMedia);

    const urlLang = new URLSearchParams(location.search).get('lang');
    if (!api) {
      await applyLanguage(I18N.isSupported(urlLang) ? urlLang : 'en');
      $('os-name').textContent = t('Static preview');
      $('run-button').disabled = true;
      notify(t('Launch the desktop application to activate real diagnostics.'));
      populatePreferences();
      return;
    }

    if (browserMode) {
      $('browser-notice').hidden = false;
    }

    api.onTask(addEvent);
    api.onCheck(onCheck);
    api.onStart(onStart);
    api.onComplete(onComplete);
    api.onToast(e => notify(tr(e.title) + ': ' + tr(e.body), e.level === 'error'));
    api.onManual(addManual);
    if (api.onUpdate) {
      api.onUpdate(info => {
        const msg = UIH.formatDownloadProgress ? UIH.formatDownloadProgress(info) : '';
        if (msg && $('live-text')) $('live-text').textContent = tr(msg);
        if (info?.status === 'downloading' && Number.isFinite(info.pct) && $('progress-fill') && $('progress-label')) {
          $('progress-fill').style.width = `${info.pct}%`;
          $('progress-label').textContent = `${info.pct}%`;
        }
      });
    }
    if (api.onAppUpdate) api.onAppUpdate(showUpdate);

    const data = await safeCall(() => api.bootstrap(), 'Could not access the diagnostic service');
    if (!data) return;
    softwareRendering = !!data.softwareRendering;
    prefs = data.settings || {};
    historyItems = data.reports || [];

    if (I18N.isSupported(prefs.language)) await applyLanguage(prefs.language);
    else if (browserMode) {
      // In browser/web preview mode, default directly to detected language without blocking arrival popup.
      const detected = I18N.detect(data.locales || navigator.languages);
      await applyLanguage(detected);
    } else {
      const detected = I18N.detect(data.locales || navigator.languages);
      await applyLanguage(detected);
      const chosen = await askLanguage(detected);
      await saveLanguage(chosen);
    }

    showSystem(data.system, data.platform);
    if (data.appVersion) $('build-number').textContent = 'v' + data.appVersion;
    populatePreferences();
    renderSavedDeviceCards(prefs.deviceTests);
    renderHistory();
    if (data.currentRun?.finished_at) onComplete(data.currentRun);
    loadBackups();
    if (prefs.diagnosticsAtLaunch && !browserMode) start();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
