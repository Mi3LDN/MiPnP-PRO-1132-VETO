'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { pdfSummary } = require('./summary-pdf');

function redact(value) {
  const home = os.homedir();
  let result = String(value ?? '');
  if (home && home !== '/') {
    const escapedHome = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(escapedHome, process.platform === 'win32' ? 'gi' : 'g'), '~');
  }
  // IPv4 addresses, but not four-part version numbers such as "Zoom 7.2.5.123" or "7.2.5.1 -> 7.2.6.124".
  result = result.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (match, offset, all) => {
    if (!match.split('.').every(part => Number(part) <= 255)) return match;
    const before = all.slice(Math.max(0, offset - 24), offset), after = all.slice(offset + match.length, offset + match.length + 6);
    if (/(?:\bv|\bversion|\bzoom|->|→)\s*$/i.test(before) || /^\s*(?:->|→)/.test(after)) return match;
    return '[IP REDACTED]';
  });
  // IPv6 addresses (full or compressed with >=2 colons, excluding ISO timestamps like 12:34:56).
  result = result.replace(/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{0,4}\b/gi, match => {
    if (/^\d{2}:\d{2}:\d{2}$/.test(match)) return match;
    return '[IP REDACTED]';
  });
  result = result.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL REDACTED]');
  // Keep the field name; remove the value, including an authentication scheme such as "Bearer abc123".
  result = result.replace(/\b(token|password|secret|authorization)\s*[:=]\s*(?:(?:bearer|basic|digest|token|negotiate)\s+)?\S+/gi, '$1=[REDACTED]');
  return result;
}
// Version fields hold version numbers, never addresses, so they are kept as they are.
const VERSION_FIELD = /^(?:version|currentVersion|latestVersion|appVersion)$/;
function sanitized(obj) {
  if (typeof obj === 'string') return redact(obj);
  if (Array.isArray(obj)) return obj.map(sanitized);
  if (obj && typeof obj === 'object') {
    return Object.fromEntries(Object.entries(obj).filter(([key]) => !/^(accessToken|refreshToken|password|credential|meetingId|chatContent|authorization|userName|loginEmail)$/i.test(key))
      .map(([key, value]) => [key, VERSION_FIELD.test(key) && typeof value === 'string' && /^\d+(?:\.\d+){1,3}$/.test(value) ? value : sanitized(value)]));
  }
  return obj;
}
function safeRunId(id) { if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27,36}$/i.test(id)) throw new Error('Invalid report ID'); return id; }
function escPdf(s) { return String(s).replace(/[\x00-\x1f]/g, ' ').normalize('NFKD').replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
function wrapped(text, width = 95) {
  const words = String(text).split(/\s+/); let line = ''; const out = [];
  for (const word of words) {
    if (!word) continue;
    if ((line + ' ' + word).length > width && line) { out.push(line); line = ''; }
    if (word.length > width) { if (line) out.push(line); out.push(word.slice(0, width)); line = ''; continue; }
    line += (line ? ' ' : '') + word;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}
// Dependency-free, searchable text PDF for offline reports. Not a print-layout library.
function simplePdf(lines) {
  const pages = []; let page = [];
  for (const entry of lines) {
    const linesOfEntry = wrapped(entry, 93);
    for (const line of linesOfEntry) { if (page.length >= 46) { pages.push(page); page = []; } page.push(line); }
  }
  if (page.length || !pages.length) pages.push(page);
  const objs = [];
  const add = s => { objs.push(s); return objs.length; };
  const catalog = add(''); const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
  const strongFontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds = [];
  for (let n = 0; n < pages.length; n++) {
    const contentLines = [
      '0.10 0.12 0.14 rg 0 763 612 79 re f',
      '0.84 0.66 0.17 rg 0 760 612 4 re f',
      '0.95 0.85 0.57 rg BT /F2 16 Tf 38 806 Td (MiPnP+ PRO 1132 VETO) Tj ET',
      '0.67 0.67 0.66 rg BT /F1 9 Tf 38 787 Td (ZOOM HEALTH CHECK  -  LOCAL DIAGNOSTIC REPORT) Tj ET',
      '0.16 0.19 0.22 rg BT /F1 9 Tf 38 738 Td 13 TL'
    ];
    for (const line of pages[n]) contentLines.push(`(${escPdf(line)}) Tj T*`);
    contentLines.push('ET');
    contentLines.push(`0.75 0.59 0.19 rg 38 59 536 1 re f`);
    contentLines.push(`0.35 0.37 0.40 rg BT /F1 8 Tf 38 42 Td (MiPnP+ PRO 1132 VETO  .  ZOOM HEALTH CHECK) Tj ET`);
    contentLines.push(`0.35 0.37 0.40 rg BT /F1 8 Tf 525 42 Td (PAGE ${n + 1}/${pages.length}) Tj ET`);
    const content = contentLines.join('\n');
    const bytes = Buffer.byteLength(content, 'latin1');
    const contentId = add(`<< /Length ${bytes} >>\nstream\n${content}\nendstream`);
    const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${strongFontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`;
  const parts = ['%PDF-1.4\n'];
  const offsets = [0]; let pos = Buffer.byteLength(parts[0]);
  for (let i = 0; i < objs.length; i++) {
    offsets.push(pos); const block = `${i + 1} 0 obj\n${objs[i]}\nendobj\n`; parts.push(block); pos += Buffer.byteLength(block, 'latin1');
  }
  const xrefAt = pos;
  parts.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  parts.push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return Buffer.from(parts.join(''), 'latin1');
}
// ANSI (terminal colour) version of the text report: same content, every line colour-coded by status.
// View with `cat summary.ansi` in Terminal / PowerShell. Brand colours: MiPnP+ stainless silver, PRO stainless gold.
// App theme colours: text, pastel green, amber, pink-red, grey, cyan, purple (headings).
const ANSI = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', silver: '\x1b[1;38;2;236;238;242m', gold: '\x1b[1;38;2;162;107;255m', green: '\x1b[38;2;157;242;203m', amber: '\x1b[38;2;255;194;102m', red: '\x1b[38;2;255;92;124m', grey: '\x1b[38;2;155;161;172m', cyan: '\x1b[38;2;0;229;255m' };
function ansiTone(line) {
  if (/^(MiPnP\+ PRO)/.test(line)) return ANSI.silver + 'MiPnP+ ' + ANSI.gold + 'PRO' + ANSI.reset + ANSI.gold + line.slice('MiPnP+ PRO'.length) + ANSI.reset;
  if (/^[=-]{4,}$/.test(line)) return ANSI.dim + line + ANSI.reset;
  if (/^[A-Z0-9 /&-]{6,}$/.test(line)) return ANSI.bold + ANSI.gold + line + ANSI.reset;
  if (/^(PASSED|\[PASS\])/.test(line)) return ANSI.green + line + ANSI.reset;
  if (/^(WARNING|DEFERRED|\[WARN\])/.test(line)) return ANSI.amber + line + ANSI.reset;
  if (/^(FAILED|\[FAIL\])/.test(line)) return ANSI.red + line + ANSI.reset;
  if (/^(SKIPPED|\[INFO\]|RUNNING)/.test(line)) return ANSI.grey + line + ANSI.reset;
  if (/^Result: Ready/.test(line)) return ANSI.green + line + ANSI.reset;
  if (/^Result: (Incomplete)/.test(line)) return ANSI.red + line + ANSI.reset;
  if (/^Result:/.test(line)) return ANSI.amber + line + ANSI.reset;
  if (/^- /.test(line)) return ANSI.cyan + line + ANSI.reset;
  return line;
}
// The ANSI report opens with the logo and wordmark in ANSI (core/ansi-logo.js).
function reportAnsi(report) { return require('./ansi-logo').ansiBanner({ version: report.system?.appVersion || '' }) + '\n\n' + reportLines(report).map(ansiTone).join('\n') + '\n' + ANSI.reset; }
function reportLines(report) {
  const lines = [
    'MiPnP+ PRO 1132 VETO | ZOOM HEALTH CHECK — DIAGNOSTIC REPORT',
    '============================================================',
    `Run ID: ${report.run_id} | Profile: ${report.profile || 'standard'} | Schema: v${report.schema_version || 2}`,
    `Started: ${report.started_at}`, `Finished: ${report.finished_at || 'Interrupted'}`,
    `Result: ${report.outcome || 'Incomplete'} | Readiness: ${report.readiness_score ?? 'N/A'}/100`,
    `Baseline readiness: ${report.baseline_readiness_score ?? 'N/A'}/100 | Post-repair readiness: ${report.post_readiness_score ?? 'Not run'}`,
    `System: ${report.system?.os || 'Unverified'} | Architecture: ${report.system?.arch || 'N/A'}`,
    `Zoom: ${report.zoom?.installed ? 'Installed' : 'Not detected'} | Version: ${report.zoom?.version || 'Unknown'} | Running: ${report.zoom?.running ? 'Yes' : 'No'}`,
    `Update check: ${report.zoom?.update?.status || 'Not checked'} | Latest release: ${report.zoom?.update?.latestVersion || 'Unverified'}`,
    `Network to Zoom: latency ${report.network_quality?.latency_ms ?? 'n/a'} ms | jitter ${report.network_quality?.jitter_ms ?? 'n/a'} ms | download ${report.network_quality?.download_mbps ?? 'n/a'} Mbps${Number.isFinite(report.network_quality?.loss_pct) && report.network_quality.loss_pct > 0 ? ` | loss ${report.network_quality.loss_pct}%` : ''}`,
    `Device tests: ${['camera', 'mic', 'speaker'].map(k => { const d = report.device_tests?.[k]; return `${k === 'mic' ? 'microphone' : k} ${d ? (d.status === 'pass' ? 'OK' : 'problem') : 'not tested'}`; }).join(' | ')}`,
    `Meeting check: ${report.meeting ? (report.meeting.in_meeting ? 'a meeting appeared to be in progress' : 'no meeting detected') : 'not needed (Zoom was not running)'}`
  ];
  for (const key of ['camera', 'mic', 'speaker']) {
    const test = report.device_tests?.[key];
    if (test?.detail) lines.push(`  ${key === 'mic' ? 'microphone' : key}: ${redact(test.detail)}${test.at ? ' (' + test.at + ')' : ''}`);
  }
  if (report.triage?.primaryDiagnosis) {
    lines.push('', 'ROOT-CAUSE TRIAGE', '-----------------');
    lines.push(`Primary diagnosis (${report.triage.primaryDiagnosis.confidence}): ${redact(report.triage.primaryDiagnosis.title)}`);
    lines.push(`Summary: ${redact(report.triage.primaryDiagnosis.summary)}`);
    lines.push(`Error 1132 assessment: ${redact(report.triage.error1132Assessment || '')}`);
    for (const c of report.triage.correlations || []) {
      lines.push(`- [${String(c.severity || 'info').toUpperCase()}] ${redact(c.title)}: ${redact(c.summary)}`);
    }
  }
  lines.push('', 'TASK-BY-TASK AUDIT', '------------------');
  for (const task of report.tasks || []) lines.push(`${String(task.status).toUpperCase().padEnd(9)} ${String(task.label).slice(0, 28).padEnd(29)} ${task.elapsed_ms ?? 0}ms | ${redact(task.detail || '')}`);
  lines.push('', 'DIAGNOSTIC DETAILS', '------------------');
  for (const c of report.checks || []) {
    lines.push(`[${String(c.status || 'info').toUpperCase()}] ${c.name || c.id}: ${redact(c.detail || '')}`);
    if (c.recommendation) lines.push(`   Recommendation: ${redact(c.recommendation)}`);
  }
  lines.push('', 'BEFORE / AFTER CHECKPOINT', '-------------------------');
  lines.push(`After run: Zoom ${report.after?.zoom_running ? 'running / protected' : 'not running or unverified'}; ${report.after?.cache_locations ?? 'unknown'} repairable caches remain.`);
  if (report.post_checks?.length) lines.push(`Post-repair: ${report.post_checks.filter(x => x.status === 'pass').length}/${report.post_checks.length} checks passed. Score delta: ${(report.post_readiness_score ?? 0) - (report.baseline_readiness_score ?? 0)}.`);
  lines.push('', 'ACTIONS AND RECOVERY', '--------------------');
  if (!report.changes?.length) lines.push('No device data was modified during this run.');
  for (const c of report.changes || []) lines.push(`- ${c.action} | Backup: ${c.backup_id || 'none'} | ${redact(c.detail || '')}`);
  if (report.deferred?.length) { lines.push('', 'DEFERRED / NEEDS ATTENTION', '--------------------------'); for (const d of report.deferred) lines.push(`- ${redact(d)}`); }
  lines.push('', 'PLATFORM WORKFLOW COVERAGE', '-------------------------');
  const coverage = report.workflow_coverage;
  lines.push(`Workflow status: ${coverage?.status || 'not inspected'}; ${coverage?.steps?.length || 0} documented stages`);
  for (const step of coverage?.steps || []) lines.push(`[${step.policy}] ${step.platform} | ${step.name}: ${step.implementation}`);
  lines.push('', '1132 GUIDANCE', '-------------', 'Error 1132 may require Zoom Support. This utility does not change account restrictions.', 'If error 1132 persists, use the Report to Zoom option at the error dialog and confirm the subsequent email.', 'https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0069762', '', 'PRIVACY', '-------', 'Locally generated report. Private addresses, emails and system usernames are masked.', 'No credentials, meeting/chat content, or Zoom logs are included.', `Audit event chain: ${report.audit_hash || 'N/A'}`);
  return lines;
}

function pruneManualLog(filePath, days = 30, maxEntries = 500) {
  if (!fs.existsSync(filePath)) return 0;
  const cutoff = Date.now() - Math.max(7, days) * 86400_000;
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return 0;
  const kept = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (!entry.at || Date.parse(entry.at) >= cutoff) kept.push(line);
    } catch { /* drop malformed lines */ }
  }
  const trimmed = kept.slice(-maxEntries);
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, trimmed.length ? trimmed.join('\n') + '\n' : '', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return trimmed.length;
}

class ReportStore {
  constructor(baseDir) { this.root = path.join(baseDir, 'runs'); fs.mkdirSync(this.root, { recursive: true, mode: 0o700 }); }
  folder(runId) { return path.join(this.root, safeRunId(runId)); }
  start(report) { const dir = this.folder(report.run_id); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); this.save(report); return dir; }
  event(runId, event) { fs.appendFileSync(path.join(this.folder(runId), 'audit.jsonl'), JSON.stringify(event) + '\n', { encoding: 'utf8', mode: 0o600 }); }
  save(report) {
    const dir = this.folder(report.run_id); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'report.json'); const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(sanitized(report), null, 2), { mode: 0o600 }); fs.renameSync(tmp, file);
  }
  complete(report) {
    this.save(report); const dir = this.folder(report.run_id);
    const lines = reportLines(sanitized(report));
    fs.writeFileSync(path.join(dir, 'summary.txt'), lines.join('\n') + '\n', { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'summary.ansi'), reportAnsi(sanitized(report)), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'summary.pdf'), pdfSummary(sanitized(report)), { mode: 0o600 });
    return { json: path.join(dir, 'report.json'), txt: path.join(dir, 'summary.txt'), pdf: path.join(dir, 'summary.pdf') };
  }
  get(runId) { return JSON.parse(fs.readFileSync(path.join(this.folder(runId), 'report.json'), 'utf8')); }
  verifyAudit(runId) {
    const events = fs.readFileSync(path.join(this.folder(runId), 'audit.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
    if (!events.length) return { valid: false, events: 0, reason: 'No audit events' };
    let previous = 'GENESIS';
    for (const line of events) {
      let event;
      try { event = JSON.parse(line); } catch { return { valid: false, events: events.length, reason: 'Invalid audit entry' }; }
      const { hash, ...payload } = event;
      const expected = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      if (event.prev_hash !== previous || hash !== expected || event.run_id !== runId) return { valid: false, events: events.length, reason: 'Audit chain mismatch' };
      previous = hash;
    }
    const stored = this.get(runId);
    return { valid: stored.audit_hash === previous, events: events.length, reason: stored.audit_hash === previous ? 'Verified chain' : 'Final hash mismatch', final_hash: previous };
  }
  list() {
    return fs.readdirSync(this.root, { withFileTypes: true })
      .filter(e => e.isDirectory() && /^[0-9a-f-]{36}$/i.test(e.name))
      .map(e => {
        try {
          const r = this.get(e.name);
          return {
            id: r.run_id,
            started_at: r.started_at,
            finished_at: r.finished_at,
            outcome: r.outcome,
            readiness_score: r.readiness_score,
            baseline_readiness_score: r.baseline_readiness_score ?? null,
            profile: r.profile || 'standard',
            diagnosis: r.triage?.primaryDiagnosis?.title || null,
            task_count: r.tasks?.length || 0
          };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
  exportFile(runId, format) { if (!['pdf', 'txt', 'json', 'ansi'].includes(format)) throw new Error('Unsupported report format.'); return path.join(this.folder(runId), format === 'json' ? 'report.json' : `summary.${format}`); }
  prune(days = 30) {
    const cutoff = Date.now() - Math.max(7, days) * 86400_000;
    for (const item of this.list()) {
      if (!item.finished_at) continue;
      if (Date.parse(item.finished_at) < cutoff) fs.rmSync(this.folder(item.id), { recursive: true, force: true });
    }
  }
}
module.exports = { ReportStore, reportLines, reportAnsi, simplePdf, sanitized, redact, pruneManualLog };
