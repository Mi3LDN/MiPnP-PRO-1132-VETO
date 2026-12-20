'use strict';
/** The one-page summary as HTML, for all desktop PDFs. Chromium prints it (main.js) so every script
 *  (Arabic, Hindi, Chinese, Japanese, Korean, Polish, Turkish…) is shaped and drawn correctly.
 *  Positions are in points and mirror core/summary-pdf.js (US Letter landscape, 792 x 612 pt).
 *  CLI and browser exports retain the dependency-free PDF. */
const fs = require('node:fs');
const path = require('node:path');

const { themes, typography } = require('./design-tokens.json');
let embeddedFonts;
function fontStyles() {
  if (!embeddedFonts) {
    embeddedFonts = ['BarlowCondensed-Regular', 'BarlowCondensed-Bold', 'ShareTechMono-Regular'].map(name => {
      const data = fs.readFileSync(path.join(__dirname, '..', 'assets', 'fonts', name + '.woff2')).toString('base64');
      const family = name.startsWith('Share') ? 'Share Tech Mono' : 'Barlow Condensed';
      return `@font-face{font-family:"${family}";font-weight:${name.endsWith('Bold') ? 700 : 400};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    }).join('\n');
  }
  return embeddedFonts;
}
const { aiLinesSvg } = require('./ai-lines');
const tone = s => ['pass', 'passed', 'ready'].includes(String(s).toLowerCase()) ? 'pass'
  : ['fail', 'failed', 'incomplete'].includes(String(s).toLowerCase()) ? 'fail'
  : ['warn', 'warning', 'deferred', 'needs attention', 'cancelled'].includes(String(s).toLowerCase()) ? 'warn' : 'none';
const esc = v => String(v ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
function clock(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '--:--:--' : d.toISOString().slice(11, 19); }
function duration(a, b) { const ms = new Date(b) - new Date(a); if (!Number.isFinite(ms) || ms < 0) return null; const s = Math.round(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }

const ICONS = {
  chart: 'M4 20v-7M10 20V8M16 20v-9M21 20V4',
  monitor: 'M3 4h18v12H3zM9 20h6M12 16v4',
  video: 'M2 6h14v12H2zM16 10l6-4v12l-6-4',
  wifi: 'M2 9c5-6.7 15-6.7 20 0M5.5 13c3.6-4 9.4-4 13 0M9 17c1.6-1.9 4.4-1.9 6 0M12 21h.1',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  alert: 'M12 3 22 20H2zM12 9v5M12 17h.1',
  target: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20zM12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10zM12 12h.1'
};
const icon = (name, size, col) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${col}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`;
// Rough text width in em: wide (CJK/Hangul) glyphs ~1em, others ~0.56em.
const ems = s => [...String(s)].reduce((w, ch) => w + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1 : ch === ' ' ? 0.28 : 0.56), 0);
const fitSize = (s, max, width) => Math.max(10, Math.min(max, Math.floor((width / Math.max(1, ems(s))) * 10) / 10));
/** @param tr translator from core/i18n.js (tr for engine text, t for templates), code for lang/dir. */
function summaryHtml(report, L, options = {}) {
  const light = options.theme === 'light';
  const p = light ? themes.light : themes.dark;
  const COL = {
    ink: p.text, grey: p.muted, line: p.line, paper: p.bg, card: p.surface, card2: p.surface2,
    rowAlt: p.inset, dark: light ? p.inset : p.onAccent, charcoal: p.bg, accent: p.accent,
    info: p.info, green: p.pass, amber: p.warn, red: p.fail, muted: p.faint
  };
  const toneColour = t => ({ pass: COL.green, warn: COL.amber, fail: COL.red })[t] || COL.muted;
  function statusIcon(t, size) {
    const g = t === 'pass' ? '<path d="m7.2 12.2 3.3 3.3 6.3-6.6"/>' : t === 'fail' ? '<path d="m8.3 8.3 7.4 7.4M15.7 8.3l-7.4 7.4"/>' : t === 'warn' ? '<path d="M12 6.5v6.5M12 17h.01"/>' : '<path d="M7.5 12h9"/>';
    return `<svg class="st" width="${size}" height="${size}" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="${toneColour(t)}"/><g fill="none" stroke="${COL.dark}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">${g}</g></svg>`;
  }

  const t = (s, ...a) => L.t(s, ...a), tr = s => L.tr(s);
  const statusWord = s => t(({ passed: 'Passed', pass: 'Passed', warning: 'Warning', warn: 'Warning', failed: 'Failed', fail: 'Failed', deferred: 'Deferred', skipped: 'Skipped', info: 'Info', running: 'Running' })[s] || String(s));
  const logo = options.logoPath || path.join(__dirname, '..', 'assets', 'report-logo.png');
  const logoUri = 'data:image/png;base64,' + fs.readFileSync(logo).toString('base64');
  const tasks = (report.tasks || []).filter(x => x && x.status !== 'running');
  const checks = report.checks || [], deferred = report.deferred || [];
  const checkById = id => checks.find(x => x.id === id);
  const outcomeEn = report.outcome || 'Incomplete', outcome = tr(outcomeEn);
  const score = Number.isFinite(report.readiness_score) ? report.readiness_score : null;
  const passedChecks = checks.filter(x => x.status === 'pass').length, warnChecks = checks.filter(x => x.status === 'warn' || x.status === 'fail').length;
  const ot = tone(outcomeEn), bannerTone = score === 100 ? 'pass' : ot === 'pass' ? 'warn' : ot;
  const scoreCol = score === null ? COL.muted : score === 100 ? COL.green : score >= 75 ? COL.amber : COL.red;
  const triagePrimary = report.triage?.primaryDiagnosis;
  const explain = report.error ? t('Run incomplete: {0}', tr(report.error))
    : triagePrimary && triagePrimary.severity !== 'ok' ? `${tr(triagePrimary.title)}: ${tr(triagePrimary.summary)}`
    : outcomeEn === 'Ready' ? t('Diagnostics completed. No outstanding items were found in the measured checks.')
    : t('Diagnostics completed with {0} item(s) to review below.', warnChecks + deferred.length);
  const nm = t('Not measured');
  const dev = (() => { const d = report.device_tests || {}; const k = ['camera', 'mic', 'speaker'].filter(x => d[x]); if (!k.length) return [t('Not tested yet'), 'none']; const bad = k.filter(x => d[x].status === 'fail'); return bad.length ? [t('Problem: {0}', bad.map(x => t(x === 'mic' ? 'microphone' : x)).join(', ')), 'fail'] : [t('{0}/3 tested OK', k.length), 'pass']; })();
  const close = tasks.find(x => x.id === 'close-zoom');
  const cards = [
    ['Run Summary', 'chart', [
      ['Result', outcome, tone(outcomeEn)], ['Readiness', score === null ? nm : `${score}/100`, score === null ? 'none' : score === 100 ? 'pass' : score >= 75 ? 'warn' : 'fail'],
      ['Started', `${String(report.started_at || '').slice(0, 10)} ${clock(report.started_at)} UTC`, null], ['Duration', duration(report.started_at, report.finished_at) || t('Unknown'), null],
      ['Checks', t('{0} ({1} passed, {2} to review)', checks.length, passedChecks, warnChecks), warnChecks ? 'warn' : checks.length ? 'pass' : 'none']]],
    ['System Overview', 'monitor', [
      ['OS', report.system?.os || t('Unknown'), null], ['Processor', tr(report.system?.processor || report.system?.device || report.system?.arch || 'Unknown'), null],
      ['Memory', report.system?.memoryGb ? `${report.system.memoryGb} GB` : t('Unknown'), checkById('memory')?.status || null], ['Storage', tr(checkById('storage')?.detail) || nm, checkById('storage')?.status || null],
      ['Power', tr(checkById('power')?.detail) || nm, checkById('power')?.status || null]]],
    ['Zoom Status', 'video', [
      ['Client', report.zoom?.installed ? (report.zoom.version ? t('Installed (v{0})', report.zoom.version) : t('Installed')) : t('Not detected'), report.zoom?.installed ? 'pass' : 'warn'],
      ['Updates', report.zoom?.update?.status === 'current' ? t('Current') : report.zoom?.update?.status === 'update-available' ? t('v{0} available', report.zoom.update.latestVersion) : t('Not verified'), checkById('zoom-update')?.status || 'none'],
      ['Closed first', statusWord(close?.status || 'skipped'), close?.status || 'none'],
      ['Meeting', report.meeting ? t(report.meeting.in_meeting ? 'In progress - left open' : 'None detected') : t('Zoom not running'), report.meeting?.in_meeting ? 'warn' : 'pass'],
      ['Cache', tr(checkById('cache')?.detail) || nm, checkById('cache')?.status || null]]],
    ['Network & Media', 'wifi', [
      ['DNS', checkById('dns')?.status === 'pass' ? t('Resolving') : checkById('dns') ? t('Failed') : nm, checkById('dns')?.status || 'none'],
      ['Secure link', checkById('secure')?.status === 'pass' ? t('zoom.us verified') : checkById('secure') ? t('Failed') : nm, checkById('secure')?.status || 'none'],
      ['Latency', report.network_quality?.latency_ms != null ? t('{0} ms (jitter {1} ms)', report.network_quality.latency_ms, report.network_quality.jitter_ms) : nm, checkById('latency')?.status || 'none'],
      ['Download', report.network_quality?.download_mbps != null ? `${report.network_quality.download_mbps} Mbps` : nm, checkById('bandwidth')?.status || 'none'],
      ['Devices', dev[0], dev[1]]]]
  ];
  const main = tasks.filter(x => !/^(health-|post-health-)/.test(String(x.id)) && x.status !== 'skipped');
  const rank = x => x.status === 'failed' ? 0 : ['warning', 'deferred'].includes(x.status) ? 1 : x.risk && x.risk !== 'read-only' ? 2 : 3;
  const rows = main.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).slice(0, 9).sort((a, b) => a.i - b.i).map(o => o.x);
  const hidden = main.length - rows.length + tasks.filter(x => x.status === 'skipped').length;
  const items = [
    ...['camera','mic','speaker'].filter(k => report.device_tests?.[k]?.status === 'fail')
      .map(k => ({ t: 'fail', title: t(k === 'mic' ? 'microphone' : k), detail: report.device_tests[k].detail })),
    ...checks.filter(x => x.status === 'fail').map(x => ({ t: 'fail', title: x.name, detail: x.detail })),
    ...tasks.filter(x => x.status === 'failed' && !/^(health-|post-health-)/.test(x.id)).map(x => ({ t: 'fail', title: x.label, detail: x.detail })),
    ...checks.filter(x => x.status === 'warn').map(x => ({ t: 'warn', title: x.name, detail: x.detail })),
    ...tasks.filter(x => x.status === 'warning' && !/^(health-|post-health-)/.test(x.id)).map(x => ({ t: 'warn', title: x.label, detail: x.detail })),
    ...deferred.map(d => ({ t: 'warn', title: 'Deferred', detail: d }))
  ];
  const seen = new Set(), uniq = items.filter(i => { const k = String(i.title).toLowerCase() + i.detail; if (seen.has(k)) return false; seen.add(k); return true; });
  const recs = [...new Set([
    ...(report.triage?.actionPlan || []).map(a => tr(a.title)),
    ...checks.filter(x => ['fail', 'warn'].includes(x.status) && x.recommendation).map(x => tr(x.recommendation)),
    ...(deferred.length ? [t('Review the deferred items above, then run the recovery again.')] : [])
  ])];
  if (!uniq.length && outcomeEn !== 'Ready') {
    uniq.push({ t: 'warn', title: outcome, detail: report.error || t('Review the items marked for attention above, then run the recovery again.') });
  }
  if (uniq.length && !recs.length) recs.push(t('Review the items marked for attention above, then run the recovery again.'));
  if (!recs.length) recs.push(t('No action needed. Join your Zoom meeting as normal.'));
  if (recs.length < 3) recs.push(t('Re-run diagnostics after any change to confirm a Ready status.'));
  if (recs.length < 3 && score !== 100) recs.push(t('Keep this report in case Zoom Support asks for it.'));

  const head = (title, ic) => `<div class="sh">${icon(ic, 15, COL.accent)}<span>${esc(t(title))}</span></div>`;
  const cardHtml = ([title, ic, rs], i) => `<div class="card" style="inset-inline-start:${26 + i * 188}pt">${head(title, ic)}${rs.map(([label, value, st]) => {
    const tt = st ? tone(st) : null, strong = Boolean(tt && tt !== 'none');
    return `<div class="kv"><span class="k">${esc(t(label))}</span><span class="v${strong ? ' b' : ''}" style="color:${strong ? toneColour(tt) : COL.ink}">${esc(value)}</span>${tt ? statusIcon(tt, 10.4) : ''}</div>`;
  }).join('')}</div>`;
  const generated = `${String(report.finished_at || report.started_at || '').slice(0, 10)} ${clock(report.finished_at || report.started_at)} UTC`;

  return `<!doctype html><html lang="${esc(L.code)}" dir="${L.dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<style>
${fontStyles()}
@page{size:11in 8.5in;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:792pt;height:612pt;overflow:hidden}
body{position:relative;background:${COL.paper};color:${COL.ink};font-family:"Helvetica Neue",Helvetica,Arial,"Segoe UI","Noto Sans","Noto Sans Arabic","Noto Sans Devanagari","PingFang SC","Microsoft YaHei","Hiragino Sans","Yu Gothic","Apple SD Gothic Neo","Malgun Gothic",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.abs{position:absolute}
.band{left:0;right:0;top:0;height:112pt;background:${COL.charcoal}}
.bandline{left:0;right:0;top:112pt;height:3pt;background:${COL.accent}}
.lines{top:0;left:120pt;width:672pt;height:112pt;opacity:.35}.lines svg{width:100%;height:100%;display:block}
[dir=rtl] .lines{left:0;transform:scaleX(-1)}
.logo{top:10pt;inset-inline-start:26pt;width:92pt;height:92pt}
.title{top:30pt;inset-inline-start:134pt;font-size:26pt;font-weight:700;line-height:1.1;white-space:nowrap;padding-bottom:4pt}
.title .w{color:${COL.ink}}.title .o{color:${light ? p.warn : p.accent}}
.sub{top:84pt;inset-inline-start:134pt;font-size:8pt;color:${COL.muted};white-space:nowrap}
.banner{top:22pt;inset-inline-start:512pt;width:254pt;height:66pt;border-radius:10pt;background:${COL.card};display:flex;align-items:center;gap:9pt;padding:0 14pt}
.banner .mid{flex:1;min-width:0}.banner .lbl{font-size:7.6pt;font-weight:700;color:${COL.muted};letter-spacing:.8pt;line-height:1.15;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.banner .out{font-size:15pt;font-weight:700;margin-top:3pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.banner .sc{text-align:end;flex-shrink:0}.banner .sc .scn{font-size:15pt;font-weight:700;margin-top:3pt;white-space:nowrap}
.explain{top:124pt;inset-inline-start:26pt;width:740pt;font-size:9.5pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card{position:absolute;top:146pt;width:176pt;height:132pt;background:${COL.card};border-radius:6pt;overflow:hidden}
.sh{height:24pt;background:${COL.card2};display:flex;align-items:center;gap:7pt;padding:0 9pt;color:${COL.ink};font-size:10.5pt;font-weight:700;white-space:nowrap;overflow:hidden}
.ic{flex-shrink:0}.st{flex-shrink:0}
.kv{display:flex;align-items:center;gap:5pt;height:19pt;margin:0 8pt;border-top:.5pt solid ${COL.line};font-size:7.6pt}
.kv:first-of-type{border-top:0;margin-top:5pt}
.kv .k{flex:0 1 auto;max-width:48%;font-weight:700;color:${COL.grey};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kv .v{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.kv .v.b{font-weight:700}
.box{position:absolute;top:292pt;height:178pt;background:${COL.card};border-radius:6pt;overflow:hidden}
.tbl{width:100%;border-collapse:collapse;font-size:7.8pt}
.tbl th{white-space:nowrap;background:${COL.rowAlt};color:${COL.grey};font-size:7.2pt;font-weight:700;text-align:start;height:15pt;padding:0 10pt}
.tbl td{height:13.4pt;padding:0 10pt;white-space:nowrap}
.tbl tr:nth-child(even) td{background:${COL.rowAlt}}
.tbl .time{color:${COL.grey};width:60pt;direction:ltr;unicode-bidi:isolate}.tbl .task{font-weight:700;max-width:280pt;overflow:hidden;text-overflow:ellipsis}
.tbl .res{width:80pt;font-weight:700}.tbl .res span{display:inline-flex;align-items:center;gap:4pt}
.more{position:absolute;bottom:4pt;inset-inline-start:10pt;font-size:7pt;color:${COL.grey}}
.item{display:flex;gap:8pt;padding:2pt 10pt;border-top:.5pt solid ${COL.line}}.item:first-of-type{border-top:0;margin-top:3pt}
.item .body{flex:1;min-width:0}.item .tt{font-size:8.6pt;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item .dd{font-size:7.4pt;color:${COL.grey};line-height:1.15;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:1pt}
.tag{display:inline-flex;align-items:center;justify-content:center;flex:0 0 58.5pt;width:58.5pt;height:15pt;align-self:flex-start;font-size:7.4pt;font-weight:700;line-height:1;white-space:nowrap;text-transform:uppercase;border-radius:7.5pt;border:.6pt solid}
.ok{display:flex;gap:9pt;align-items:center;padding:14pt 14pt}.ok b{display:block;color:${COL.green};font-size:9.5pt}.ok span{font-size:8pt;color:${COL.grey}}
.next{top:482pt;inset-inline-start:26pt;width:740pt;height:94pt;background:${COL.card};border-radius:6pt;overflow:hidden}
.next .nh{height:22pt;background:${COL.card2};display:flex;align-items:center;gap:7pt;padding:0 9pt;color:${COL.ink};font-size:10.5pt;font-weight:700}
.next .cols{display:flex;height:72pt}
.next .col{flex:1;display:flex;gap:11pt;padding:9pt 12pt 6pt 13pt;border-inline-start:.6pt solid ${COL.line}}.next .col:first-child{border-inline-start:0}
.num{flex-shrink:0;width:22pt;height:22pt;border-radius:50%;background:${COL.green};color:${COL.dark};font-weight:700;font-size:11pt;display:flex;align-items:center;justify-content:center}
.next .txt{font-size:8.4pt;line-height:1.3;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.foot{top:588pt;inset-inline-start:26pt;width:740pt;border-top:1pt solid ${COL.line};padding-top:5pt;display:flex;justify-content:space-between;gap:12pt;font-size:7.6pt;color:${COL.grey}}
.foot .id{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.foot .brand{font-weight:700;white-space:nowrap;direction:ltr}.foot .brand .p{color:inherit}
body{font-family:${typography.ui}}
.title,.sh,.nh,.lbl,.time,.scn,.num{font-family:${typography.display}}
.card,.box,.banner,.next{border-radius:4.5pt;box-shadow:inset 0 0 0 .6pt ${COL.line}}
</style></head><body>
<div class="abs band"></div><div class="abs bandline"></div><div class="abs lines">${aiLinesSvg(672, 112, { traces: { n: 12, seed: 1132, lane: 8 }, stroke: 0.7, dot: 1.5 })}</div>
<img class="abs logo" src="${logoUri}" alt="">
<div class="abs title" style="font-size:${fitSize(t('Summary') + ' ' + t('Diagnostics Report'), 26, 364)}pt"><span class="w">${esc(t('Summary'))}</span> <span class="o">${esc(t('Diagnostics Report'))}</span></div>
<div class="abs sub">${esc(t('Local-first report | Run {0} | Full task history in the TXT and JSON files', String(report.run_id || 'unknown').slice(0, 8).toUpperCase()))}</div>
<div class="abs banner">${statusIcon(bannerTone, 30)}<div class="mid"><div class="lbl">${esc(t('SESSION READINESS'))}</div><div class="out" style="font-size:${fitSize(outcome, 15, 112)}pt;color:${toneColour(bannerTone)}">${esc(outcome)}</div></div><div class="sc"><div class="lbl">${esc(t('SCORE'))}</div><div class="scn" style="color:${scoreCol}">${score === null ? 'N/A' : score + '/100'}</div></div></div>
<div class="abs explain">${esc(explain)}</div>
${cards.map(cardHtml).join('')}
<div class="box" style="inset-inline-start:26pt;width:446pt">${head('Actions Performed', 'list')}
<table class="tbl"><thead><tr><th>${esc(t('TIME (UTC)'))}</th><th>${esc(t('TASK'))}</th><th>${esc(t('RESULT'))}</th></tr></thead><tbody>
${rows.map(x => `<tr><td class="time">${clock(x.started_at)}</td><td class="task">${esc(tr(x.label))}</td><td class="res"><span style="color:${toneColour(tone(x.status))}">${statusIcon(tone(x.status), 9.2)}${esc(statusWord(x.status))}</span></td></tr>`).join('')}
</tbody></table>${rows.length ? '' : `<div class="more" style="position:static;padding:8pt 10pt">${esc(t('No actions were recorded.'))}</div>`}
${hidden > 0 ? `<div class="more">${esc(t('+ {0} more task(s) (including skipped steps) in the TXT / JSON files.', hidden))}</div>` : ''}</div>
<div class="box" style="inset-inline-start:484pt;width:282pt">${head('Items Requiring Attention', 'alert')}
${uniq.length ? uniq.slice(0, 4).map(it => `<div class="item">${statusIcon(it.t, 16)}<div class="body"><div class="tt">${esc(tr(it.title))}</div><div class="dd">${esc(tr(it.detail || ''))}</div></div><span class="tag" style="color:${toneColour(it.t)};border-color:${toneColour(it.t)};background:${light ? p.inset : it.t === 'fail' ? '#4A2932' : '#4A402B'}">${esc(t(it.t === 'fail' ? 'Failed' : 'Warning'))}</span></div>`).join('')
  : `<div class="ok">${statusIcon('pass', 18)}<div><b>${esc(t('Nothing needs attention.'))}</b><span>${esc(t('All measured checks passed.'))}</span></div></div>`}
${uniq.length > 4 ? `<div class="more">${esc(t('+ {0} more in the TXT / JSON files.', uniq.length - 4))}</div>` : ''}</div>
<div class="abs next"><div class="nh">${icon('target', 14, COL.accent)}<span>${esc(t('Recommended Next Steps'))}</span></div><div class="cols">${recs.slice(0, 3).map((r, i) => `<div class="col"><span class="num">${i + 1}</span><span class="txt">${esc(r)}</span></div>`).join('')}</div></div>
<div class="abs foot"><span class="id">${esc(t('Report ID: {0} | Generated: {1} | Device: {2}', report.run_id || 'unknown', generated, report.system?.os || t('Unknown')))}</span><span class="brand">MiPnP+ <span class="p">PRO 1132 VETO · ZOOM HEALTH CHECK</span></span></div>
</body></html>`;
}
module.exports = { summaryHtml };
