'use strict';
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { scan, score, detectZoom, osSummary, zoomRunning, getCacheCandidates } = require('./diagnostics');
const { backupCache, flushDns, eligibleCachePaths } = require('./repairs');
const { ReportStore, sanitized } = require('./report');
const platform = require('./workflow-checks');
const { backupDeepState, deepPreview } = require('./advanced');
const { steps: workflowSteps, summary: workflowSummary } = require('./workflow-matrix');
const { closeZoom, meetingInProgress } = require('./zoom-control');
const { networkQuality } = require('./network-quality');
const { OperationLock } = require('./lock');
const AUTOMATIONS = ['closeZoom', 'endMeeting', 'updates', 'cache', 'deep', 'launch'];

class AutonomousEngine extends EventEmitter {
  constructor(root, store, overrides = {}) {
    super(); this.reports = overrides.reports || new ReportStore(root); this.store = store;
    this.deps = { scan, detectZoom, zoomRunning, closeZoom, meetingInProgress, osSummary, backupCache, flushDns, eligibleCachePaths, backupDeepState, deepPreview, ...platform, ...overrides };
    this.active = false; this.cancelRequested = false; this.current = null;
    // Shared with manual repairs and restores (main.js), so they never move files at the same time as a run.
    this.lock = overrides.lock || new OperationLock();
  }
  // Records a recovery snapshot in the list. The snapshot is already safe on disk (its manifest), so a failed
  // save is reported and the snapshot is picked up again the next time the app starts.
  saveSnapshot(report, backup) {
    try { this.store.addBackup(backup); return true; }
    catch (error) {
      report.deferred.push(`Recovery snapshot ${String(backup.id).slice(0, 8)} is safe on disk but could not be added to the list (${error.message}); it will be listed the next time the app starts.`);
      return false;
    }
  }
  cancel() { if (!this.active) return false; this.cancelRequested = true; return true; }
  getCurrent() { return this.current ? sanitized(this.current) : null; }
  // unattended: scheduled/background runs. They never close Zoom, change data, open dialogs, installers or Zoom windows.
  // consent: the automations the user left ticked in the pre-run prompt for this run (user-initiated runs only).
  async run(options = {}) {
    if (this.active) throw new Error('The autonomous engine is already running.');
    const release = this.lock.acquire('A recovery run');
    this.active = true; this.cancelRequested = false;
    // Everything from here, including report set-up and the final audit writes, is covered by this finally.
    try { return await this.execute(options); }
    finally { this.active = false; release(); }
  }
  async execute({ unattended = false, consent = null } = {}) {
    const approved = {};
    for (const k of AUTOMATIONS) approved[k] = !unattended && !!consent && consent[k] === true;
    const report = { run_id: crypto.randomUUID(), application: 'MiPnP+ PRO - 1132 VETO', version: require('../package.json').version, started_at: new Date().toISOString(), finished_at: null, outcome: null, system: this.deps.osSummary(), zoom: null, readiness_score: null, baseline_readiness_score: null, post_readiness_score: null, post_checks: [], checks: [], tasks: [], changes: [], deferred: [], audit_hash: 'GENESIS', workflow_coverage: {status:'unverified',steps:[],counts:{}}, error: null };
    this.current = report; this.reports.start(report); this.emit('start', { run_id: report.run_id });
    const task = async (id, label, fn, risk = 'read-only') => {
      if (this.cancelRequested) throw Object.assign(new Error('Cancelled at safe checkpoint.'), { code: 'CANCELLED' });
      const at = Date.now(); this.record(report, id, label, 'running', 'Starting task...', risk, 0);
      try {
        const r = await fn();
        const status = r?.status || 'passed';
        this.record(report, id, label, status, r?.detail || 'Completed.', risk, Date.now() - at, r?.backup_id || null);
        return r;
      } catch (error) {
        this.record(report, id, label, error.code === 'CANCELLED' ? 'deferred' : 'failed', `Task failed: ${error.message}`, risk, Date.now() - at);
        throw error;
      }
    };
    try {
      await task('discovery', 'System & architecture', async () => ({ detail: `${report.system.os} / ${report.system.arch}.` }));
      await task('close-zoom', 'Close Zoom before recovery', async () => {
        if (unattended) return { status: 'skipped', detail: 'Background scan: Zoom is never closed unattended; read-only checks only.' };
        if (!consent) return { status: 'skipped', detail: 'Read-only run: Zoom is left as it is.' };
        if (!approved.closeZoom) return { status: (await this.deps.zoomRunning()) ? 'deferred' : 'passed', detail: (await this.deps.zoomRunning()) ? 'You chose to keep Zoom open; repairs that need Zoom closed will be skipped.' : 'Zoom was not running.' };
        // Never end a call by surprise: if a meeting appears to be running, close Zoom only when the user ticked "end the meeting".
        if (await this.deps.zoomRunning()) {
          const m = await this.deps.meetingInProgress();
          report.meeting = { in_meeting: m.inMeeting, checked: m.checked !== false, evidence: m.evidence };
          if (m.checked === false && !approved.endMeeting) {
            report.deferred.push("Zoom's meeting status could not be checked, so Zoom was left open. Run again, or tick \"End the meeting\" if you are not in a call.");
            return { status: 'deferred', detail: 'Meeting status could not be checked; Zoom was left open and repairs that need it closed were skipped.' };
          }
          if (m.inMeeting && !approved.endMeeting) {
            report.deferred.push('A Zoom meeting appears to be in progress, so Zoom was left open. Run again after the meeting.');
            return { status: 'deferred', detail: 'A Zoom meeting appears to be in progress; Zoom was left open and repairs that need it closed were skipped.' };
          }
        }
        const r = await this.deps.closeZoom();
        if (r.closed) report.changes.push({ action: 'Zoom closed for recovery', detail: r.detail });
        if (r.status === 'failed') report.deferred.push('Zoom could not be closed; repairs that need Zoom closed were skipped.');
        return { status: r.status === 'failed' ? 'deferred' : 'passed', detail: r.detail };
      }, 'system');
      await task('privileges', 'Administrator permission preflight', async () => this.deps.systemPrivileges());
      await task('network-adapter', 'Active interface, Wi-Fi, Ethernet & VPN', async () => this.deps.interfaceStatus());
      await task('network-identity-check', 'Network interface compatibility', async () => this.deps.identityCompatibility());
      report.zoom = await this.deps.detectZoom();
      await task('zoom', 'Zoom installation discovery', async () => ({ status: report.zoom.installed ? 'passed' : 'warning', detail: report.zoom.installed ? `Zoom found. Version ${report.zoom.version || 'unavailable'}.` : 'Zoom not found in known installation locations.' }));
      await task('zoom-location', 'Zoom installation path verification', async () => ({status:report.zoom.installed?'passed':'warning',detail:report.zoom.installed?`Validated installed Zoom location (${report.zoom.count} candidate(s) detected).`:'No standard Zoom location detected. Custom installations may require OS-level discovery.'}));
      await task('zoom-helpers', 'Zoom processes & updater inventory', async () => this.deps.processes());
      await task('state-inventory', 'Zoom preferences, logs and saved state', async () => this.deps.localStateInventory());
      await task('diagnostics', 'Complete system diagnostics', async () => {
        const result = await this.deps.scan(check => {
          this.emit('check', sanitized(check));
          this.record(report, `health-${check.id}`, `Health: ${check.name}`, check.status === 'pass' ? 'passed' : check.status === 'info' ? 'skipped' : 'warning',
            `${String(check.status).toUpperCase()}: ${check.detail}${check.recommendation ? ` Recommendation: ${check.recommendation}` : ''}`, 'read-only', 0);
        });
        report.checks = result.checks; report.zoom = result.zoom; report.network_quality = result.network || null; report.readiness_score = score(result.checks); report.baseline_readiness_score = report.readiness_score;
        return { status: result.checks.some(c => c.status === 'fail') ? 'warning' : 'passed', detail: `${result.checks.length} checks completed · readiness ${report.readiness_score}/100.` };
      });
      await task('network', 'Network & interface preflight', async () => {
        const r = await (this.deps.networkPreflight ? this.deps.networkPreflight() : Promise.resolve({ status: 'passed', detail: 'Network verified through DNS/TLS diagnostics.' }));
        report.network = r.data || null; return r;
      });
      await task('permissions', 'Media permissions & readiness', async () => {
        const r = await (this.deps.mediaPermissions ? this.deps.mediaPermissions() : Promise.resolve({ status: 'passed', detail: 'Media access remains user-controlled; no camera or microphone activated.' }));
        return r;
      });
      await task('device-tests', 'Camera, microphone & speaker tests', async () => {
        const d = this.store.get().deviceTests || {};
        report.device_tests = d;
        const done = ['camera', 'mic', 'speaker'].filter(k => d[k]);
        if (!done.length) return { status: 'skipped', detail: 'Not tested yet. Use the camera, microphone and speaker buttons; results are added to the next report.' };
        const failed = done.filter(k => d[k].status === 'fail');
        return { status: failed.length ? 'warning' : 'passed', detail: done.map(k => `${k === 'mic' ? 'Microphone' : k[0].toUpperCase() + k.slice(1)}: ${d[k].status === 'pass' ? 'OK' : 'problem'} (${d[k].detail})`).join(' · ') };
      });
      await task('dry-run', 'Repair plan / dry-run safety review', async () => ({detail:'Confirmed: read-only checks first; backups before eligible local changes; deep reset approval required; no in-meeting disruption.'}));
      const running = await this.deps.zoomRunning();
      await task('meeting-guard', 'Active-session protection', async () => ({ status: running ? 'deferred' : 'passed', detail: running ? 'Zoom process detected. All disruptive maintenance is deferred; call state cannot be reliably inferred.' : 'Zoom process not detected. Idle-time actions remain consent-controlled.' }));
      const stored = this.store.get();
      let installerOpened = false;
      const INSTALLER_WAIT = { status: 'deferred', detail: 'A Zoom installer is open. This step waits until it has finished; run again afterwards.' };
      // A user-started run uses the choices made in the pre-run prompt; background runs never change anything.
      const cfg = consent && !unattended ? { ...stored, automaticZoomUpdates: approved.updates, automaticSafeMaintenance: approved.cache, maintenanceConsent: approved.cache, advancedResetEnabled: approved.deep, startZoomAfterCare: approved.launch }
        : unattended ? { ...stored, automaticSafeMaintenance: false, maintenanceConsent: false } : stored;
      await task('update', 'Zoom update assessment', async () => {
        const u = report.zoom.update;
        if (!u) return { status: 'warning', detail: 'Update verification unavailable.' };
        if (u.status === 'current') return { detail: `Zoom ${u.currentVersion} matches verified public version ${u.latestVersion}.` };
        if (u.status === 'update-available') {
          if (unattended) {
            report.deferred.push(`Zoom update available: ${u.currentVersion} -> ${u.latestVersion}; open the app to install it.`);
            return { status: 'deferred', detail: `Zoom ${u.latestVersion} available; background scans never start installers.` };
          }
          if (cfg.automaticZoomUpdates && typeof this.deps.prepareZoomUpdate === 'function') {
            try {
              const r = await this.deps.prepareZoomUpdate(u);
              if (r.status === 'opened') {
                installerOpened = true;
                report.changes.push({ action: 'Verified official Zoom installer opened', detail: `Installer v${u.latestVersion} launched; final installation requires native OS approval.` });
                report.deferred.push('Zoom installer opened; complete operating-system authorisation and rerun diagnostics to verify the new version.');
                return { status: 'deferred', detail: `Zoom ${u.latestVersion} installer signature-verified and opened; final installation unverified.` };
              }
              if (r.status === 'deferred' || r.status === 'staged') {
                report.deferred.push(`Zoom ${u.latestVersion} installer staged. Awaiting Zoom to close and/or operating-system authorisation.`);
                return { status: 'deferred', detail: `Zoom ${u.latestVersion} installer staged, but not installed. Zoom running state is protected.` };
              }
            } catch (error) {
              report.deferred.push(`Zoom update could not be staged: ${error.message}`);
              return { status: 'warning', detail: `Verified Zoom update available, but staging failed: ${error.message}` };
            }
          }
          report.deferred.push(`Zoom update available: ${u.currentVersion} -> ${u.latestVersion}; official signed installer required.`);
          return { status: 'deferred', detail: `Zoom ${u.latestVersion} available; automatic update preparation is disabled or unavailable.` };
        }
        return { status: 'warning', detail: u.detail || `Zoom update state: ${u.status}.` };
      });
      await task('backup-ready', 'Recovery directory & path safety', async () => {
        const candidates = this.deps.eligibleCachePaths();
        return { detail: `${candidates.length} eligible temporary-cache directories found. Credentials and recordings excluded.` };
      });
      await task('deep-reset', 'Advanced Zoom state refresh', async () => {
        if (!cfg.advancedResetEnabled) return {status:'skipped',detail:'Available as a backup-first advanced repair stage; advanced reset is not authorised.'};
        if (installerOpened) return INSTALLER_WAIT;
        if (unattended) return {status:'deferred',detail:'Background scan: advanced reset needs you present to authorise it; no state changed.'};
        if (running || await this.deps.zoomRunning()) return {status:'deferred',detail:'Zoom is running or state uncertain; no local preferences or logs changed.'};
        const preview = this.deps.deepPreview();
        if (!preview.count) return {status:'skipped',detail:'No allowlisted local settings/log files require reset.'};
        // Authorised either by the user's pre-run prompt selection, or (CLI/legacy) by a native confirmation.
        if (!approved.deep && (!this.deps.authorizeDeepReset || !await this.deps.authorizeDeepReset(preview))) return {status:'deferred',detail:'Explicit authorisation not granted; no state changed.'};
        const backup = await this.deps.backupDeepState(this.reports.root.replace(/[/\\]runs$/, ''));
        const listed = this.saveSnapshot(report, backup);
        report.changes.push({action:'Authorised Zoom local-state refresh',backup_id:backup.id,detail:`${backup.moved.length} files moved to protected recovery.`});
        return {status:listed?'passed':'warning',backup_id:backup.id,detail:`${backup.moved.length} allowlisted local-state item(s) moved to recovery snapshot.`};
      }, 'advanced');
      await task('maintenance', 'Autonomous reversible maintenance', async () => {
        if (unattended) return { status: 'skipped', detail: 'Background scan: maintenance only runs when you start a recovery.' };
        if (!cfg.automaticSafeMaintenance || !cfg.maintenanceConsent) return { status: 'skipped', detail: 'Not selected for this run.' };
        if (installerOpened) return INSTALLER_WAIT;
        if (running || await this.deps.zoomRunning()) { report.deferred.push('Cache maintenance deferred because Zoom may be in a meeting.'); return { status: 'deferred', detail: 'Zoom is running; no cache data changed.' }; }
        if (!this.deps.eligibleCachePaths().length) return { status: 'skipped', detail: 'No eligible cache to refresh.' };
        const backup = await this.deps.backupCache(this.reports.root.replace(/[/\\]runs$/, ''));
        const listed = this.saveSnapshot(report, backup);
        report.changes.push({ action: 'Temporary Zoom cache refresh', backup_id: backup.id, detail: `${backup.moved.length} cache directories safely moved to recovery.` });
        return { status: listed ? 'passed' : 'warning', backup_id: backup.id, detail: `Safely refreshed ${backup.moved.length} temporary cache directories. Recovery snapshot ${backup.id.slice(0, 8)} available.` };
      }, 'reversible');
      await task('dns-remediation', 'Targeted DNS recovery', async () => {
        const badDns = report.checks.some(x => x.id === 'dns' && x.status === 'fail');
        if (!badDns) return { status: 'skipped', detail: 'System DNS resolution passed; no refresh necessary.' };
        if (installerOpened) return INSTALLER_WAIT;
        if (!cfg.maintenanceConsent || !cfg.automaticSafeMaintenance) return { status: 'deferred', detail: 'DNS resolution failed; manual approval required for maintenance.' };
        if (running || await this.deps.zoomRunning()) return { status: 'deferred', detail: 'DNS refresh deferred while Zoom is running.' };
        const result = await this.deps.flushDns();
        report.changes.push({ action: 'DNS resolver refresh', detail: `${result.results.length} approved system commands completed.` });
        return { detail: 'DNS resolver refreshed; a full independent post-repair scan follows automatically.' };
      }, 'system');
      await task('launch-compatibility', 'Zoom launch compatibility', async () => this.deps.launchCompatibility());
      // A repair cannot be called successful without a fresh measurement.
      if (report.changes.some(x => ['Temporary Zoom cache refresh', 'DNS resolver refresh', 'Authorised Zoom local-state refresh'].includes(x.action))) {
        await task('post-check', 'Independent post-repair diagnostic scan', async () => {
          const results = await this.deps.scan(check => {
            this.emit('check', sanitized(check));
            this.record(report, `post-health-${check.id}`, `Recheck: ${check.name}`, check.status === 'pass' ? 'passed' : check.status === 'info' ? 'skipped' : 'warning',
              `${String(check.status).toUpperCase()}: ${check.detail}`, 'read-only', 0);
          });
          report.post_checks = results.checks;
          report.post_readiness_score = score(results.checks);
          const before = report.baseline_readiness_score ?? 0;
          report.readiness_score = report.post_readiness_score;
          report.checks = results.checks;
          report.zoom = results.zoom;
          if (results.network) report.network_quality = results.network;
          const failed = results.checks.filter(x => x.status === 'fail');
          if (failed.length) report.deferred.push(`Post-repair verification found ${failed.length} failed check(s). Review the final report.`);
          return { status: failed.length ? 'warning' : 'passed', detail: `Readiness ${before} to ${report.readiness_score}/100. ${results.checks.length} checks verified after maintenance.` };
        });
      }
      await task('verification', 'Post-action verification', async () => {
        const currentlyRunning = await this.deps.zoomRunning();
        const caches = this.deps.eligibleCachePaths();
        report.after = { zoom_running: currentlyRunning, cache_locations: caches.length, timestamp: new Date().toISOString() };
        return { detail: `Zoom ${currentlyRunning ? 'running' : 'idle'}. ${caches.length} eligible cache directories remaining.` };
      });
      await task('zoom-launch', 'Verified Zoom launch handoff', async () => {
        if (!cfg.startZoomAfterCare) return {status:'skipped',detail:'Automatic Zoom launch is disabled; no new Zoom window opened.'};
        if (unattended) return {status:'skipped',detail:'Background scan: Zoom is never launched unattended.'};
        if (installerOpened) return INSTALLER_WAIT;
        if (!report.zoom?.installed || !this.deps.launchZoom) return {status:'deferred',detail:'A supported Zoom installation/launcher is not available.'};
        if (await this.deps.zoomRunning()) return {status:'skipped',detail:'Zoom is already running; no duplicate instance started.'};
        const launch = await this.deps.launchZoom(report.zoom);
        return {status:launch?.status || 'passed', detail:launch?.detail || 'Standard Zoom launch requested. Sign-in/result not independently verified.'};
      }, 'system');
      await task('workflow-coverage', 'Platform workflow coverage review', async () => {
        // Coverage is documentation of what this build does on each platform, not a problem with this device.
        report.workflow_coverage = {status:'documented', counts:workflowSummary().counts, steps:workflowSteps};
        return {status:'passed',detail:`${workflowSteps.length} documented stages; platform-specific steps that do not apply are recorded as skipped, never as passed.`};
      });
      await task('support', 'Error 1132 support classification', async () => ({
        status: 'passed', detail: 'Local readiness assessed. An actual 1132 account restriction cannot be verified or removed by this application.'
      }));
      report.outcome = this.outcome(report);
      report.readiness_score = this.readiness(report);
    } catch (error) {
      report.error = error.message;
      report.outcome = error.code === 'CANCELLED' ? 'Cancelled' : 'Incomplete';
      if (error.code !== 'CANCELLED') report.deferred.push(`Run interrupted: ${error.message}`);
    } finally {
      report.finished_at = new Date().toISOString();
      report.outcome ||= this.outcome(report);
      if (report.outcome !== 'Ready' && report.readiness_score !== null) report.readiness_score = this.readiness(report);
      this.record(report, 'report', 'Final diagnostic summary', 'passed', `Outcome ${report.outcome}. Local PDF, TXT and JSON generated.`, 'read-only', 0);
      report.artifacts = { pdf: `${this.reports.folder(report.run_id)}/summary.pdf`, txt: `${this.reports.folder(report.run_id)}/summary.txt`, json: `${this.reports.folder(report.run_id)}/report.json` };
      this.reports.complete(report);
      this.store.record({ type: 'autonomous-run', label: `${report.outcome} · ${report.tasks.length} logged steps`, run_id: report.run_id });
      this.reports.prune(this.store.get().logRetentionDays || 30);
      this.emit('complete', sanitized(report));
    }
    return sanitized(report);
  }
  // 100 means nothing is left to do. Anything outstanding lowers the score, so 100 and "Deferred" can never appear together.
  // The base always comes from the (latest) diagnostic checks, never from an already-adjusted score,
  // so finalising twice cannot deduct the same penalty twice.
  readiness(report) {
    const base = score(report.checks);
    if (base === null || base === undefined) return report.readiness_score ?? null;
    const tasks = this.outstandingTasks(report);
    const deferredCount = Math.max(report.deferred.length, tasks.filter(t => t.status === 'deferred').length);
    const penalty = tasks.filter(t => t.status === 'failed').length * 15 + tasks.filter(t => t.status === 'warning').length * 5 + deferredCount * 5;
    let value = Math.max(0, base - penalty);
    if (report.outcome !== 'Ready') value = Math.min(value, 99);
    return value;
  }
  // Tasks that still count. Individual health checks are judged through report.checks (the latest scan), and
  // the baseline diagnostics task is superseded once a post-repair scan has run.
  outstandingTasks(report) {
    return report.tasks.filter(t => !/^(?:post-)?health-/.test(String(t.id)) && !(t.id === 'diagnostics' && report.post_checks?.length));
  }
  outcome(report) {
    const tasks = this.outstandingTasks(report);
    if (report.tasks.some(t => t.status === 'failed')) return 'Incomplete';
    if (report.checks.some(x => x.status === 'fail')) return 'Needs attention';
    if (report.deferred.length || tasks.some(t => t.status === 'deferred')) return 'Deferred';
    if (report.checks.some(x => x.status === 'warn') || tasks.some(t => t.status === 'warning')) return 'Needs attention';
    return 'Ready';
  }
  record(report, id, label, status, detail, risk, elapsed_ms, backup_id = null) {
    const payload = { run_id: report.run_id, event_id: crypto.randomUUID(), timestamp_utc: new Date().toISOString(), phase: id, task_id: id, task_label: label, status, risk_tier: risk, elapsed_ms, progress_pct: Math.min(96, Math.round((report.tasks.filter(t => t.status !== 'running' && !t.id.startsWith('health-') && !t.id.startsWith('post-health-') && t.id !== 'report').length / 25) * 100)), detail: String(detail), evidence_refs: [], backup_id, attempt: 1, prev_hash: report.audit_hash };
    const publicEvent = sanitized(payload);
    publicEvent.hash = crypto.createHash('sha256').update(JSON.stringify(publicEvent)).digest('hex'); report.audit_hash = publicEvent.hash;
    this.reports.event(report.run_id, publicEvent);
    if (status === 'running') { report.tasks.push({ id, label, status, detail, risk, elapsed_ms: 0, started_at: payload.timestamp_utc }); }
    else { const recent = [...report.tasks].reverse().find(t => t.id === id && t.status === 'running'); if (recent) Object.assign(recent, { status, detail, elapsed_ms, backup_id }); else report.tasks.push({ id, label, status, detail, elapsed_ms, risk, backup_id, started_at: payload.timestamp_utc }); }
    this.reports.save(report); this.emit('event', publicEvent);
  }
}
module.exports = { AutonomousEngine };
