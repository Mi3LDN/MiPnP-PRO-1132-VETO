'use strict';
/** Correlated Root-Cause & Triage Engine (v3.0).
 *  Synthesizes diagnostic checks, network telemetry, environment signals, Zoom update status,
 *  and device tests into a prioritized root-cause diagnosis and actionable remediation plan. */

function byId(checks, id) {
  return (checks || []).find(c => c.id === id) || null;
}

const SEVERITY_RANK = { critical: 3, warn: 2, info: 1, ok: 0 };

function analyzeHistory(report, history = []) {
  const past = (Array.isArray(history) ? history : [])
    .filter(h => h && h.run_id && h.run_id !== report.run_id && h.finished_at)
    .slice(0, 5);
  if (!past.length) return { regressions: [], consecutiveCleanRuns: 0, baselineScore: null };

  const regressions = [];
  const scoredPast = past.filter(h => typeof h.readiness_score === 'number');
  const baselineScore = scoredPast.length
    ? Math.round(scoredPast.reduce((sum, h) => sum + h.readiness_score, 0) / scoredPast.length)
    : null;

  if (baselineScore !== null && typeof report.readiness_score === 'number' && baselineScore - report.readiness_score >= 15) {
    regressions.push({
      id: 'readiness_regression',
      severity: 'warn',
      weight: 65,
      confidence: 'high',
      category: 'trend',
      i18n_key: 'triage.readiness_regression',
      i18n_params: { current: report.readiness_score, baseline: baselineScore },
      title: `Readiness dropped from ${baselineScore} to ${report.readiness_score}/100`,
      summary: `Your readiness score fell by ${baselineScore - report.readiness_score} points compared to your recent average (${baselineScore}/100).`,
      evidence: [`Recent average: ${baselineScore}/100`, `Current score: ${report.readiness_score}/100`]
    });
  }

  const pastLatencies = past.map(h => h.network_quality?.latency_ms).filter(n => typeof n === 'number' && n > 0);
  const currentLat = report.network_quality?.latency_ms;
  if (pastLatencies.length && typeof currentLat === 'number') {
    const avgLat = Math.round(pastLatencies.reduce((a, b) => a + b, 0) / pastLatencies.length);
    if (currentLat - avgLat >= 80 && currentLat >= avgLat * 1.8) {
      regressions.push({
        id: 'latency_spike_regression',
        severity: 'warn',
        weight: 60,
        confidence: 'medium',
        category: 'network',
        i18n_key: 'triage.latency_spike_regression',
        i18n_params: { current: currentLat, baseline: avgLat },
        title: `Latency spiked to ${currentLat} ms (recent average ${avgLat} ms)`,
        summary: `Connection latency to zoom.us is significantly higher than your recent baseline of ${avgLat} ms.`,
        evidence: [`Recent latency average: ${avgLat} ms`, `Current latency: ${currentLat} ms`]
      });
    }
  }

  let consecutiveCleanRuns = 0;
  for (const h of past) {
    if (h.outcome === 'Ready' && h.readiness_score === 100) consecutiveCleanRuns++;
    else break;
  }
  return { regressions, consecutiveCleanRuns, baselineScore };
}

function analyzeReport(report = {}, options = {}) {
  const checks = Array.isArray(report.checks) ? report.checks : [];
  const net = report.network || {};
  const quality = report.network_quality || {};
  const zoom = report.zoom || {};
  const devices = report.device_tests || {};
  const correlations = [];
  const actionPlan = [];

  const dns = byId(checks, 'dns');
  const secure = byId(checks, 'secure');
  const clockSkew = byId(checks, 'clock-skew');
  const tlsIssuer = byId(checks, 'tls-issuer');
  const mediaUdp = byId(checks, 'media-udp');
  const latency = byId(checks, 'latency');
  const jitter = byId(checks, 'jitter');
  const bandwidth = byId(checks, 'bandwidth');
  const install = byId(checks, 'install');
  const update = byId(checks, 'zoom-update');
  const running = byId(checks, 'running');
  const memory = byId(checks, 'memory');
  const storage = byId(checks, 'storage');

  // Rule 1: DNS offline / blocked (highest root-cause weight)
  if (dns?.status === 'fail') {
    correlations.push({
      id: 'dns_unreachable',
      severity: 'critical',
      weight: 100,
      confidence: 'high',
      category: 'network',
      i18n_key: 'triage.dns_unreachable',
      title: 'Zoom DNS resolution is blocked or offline',
      summary: 'Your device could not resolve zoom.us through the system DNS resolver. Zoom sign-in and meetings will fail until DNS resolves.',
      evidence: [dns.detail]
    });
    actionPlan.push({
      id: 'fix-dns',
      i18n_key: 'triage.action.fix_dns',
      title: 'Check internet / captive portal and flush DNS',
      detail: 'Verify Wi-Fi/Ethernet connectivity, disconnect conflicting VPNs, then run Standard Safe Recovery to refresh the local DNS cache.',
      actionType: 'profile',
      actionTarget: 'standard'
    });
  }

  // Rule 2: Clock skew + TLS failure
  if (clockSkew && ['warn', 'fail'].includes(clockSkew.status)) {
    const breaksTls = secure?.status === 'fail';
    correlations.push({
      id: 'clock_skew_tls',
      severity: breaksTls || clockSkew.status === 'fail' ? 'critical' : 'warn',
      weight: breaksTls ? 95 : 75,
      confidence: 'high',
      category: 'system',
      i18n_key: breaksTls ? 'triage.clock_skew_tls' : 'triage.clock_skew_warn',
      title: breaksTls ? 'System clock drift is breaking Zoom HTTPS/TLS' : 'System clock drift detected',
      summary: `${clockSkew.detail} Out-of-sync clocks invalidate TLS certificates and Zoom authentication tokens.`,
      evidence: [clockSkew.detail, ...(breaksTls ? [secure.detail] : [])]
    });
    actionPlan.push({
      id: 'fix-clock',
      i18n_key: 'triage.action.fix_clock',
      title: 'Enable automatic date and time (NTP)',
      detail: 'Turn on "Set time and date automatically" in system settings, then rerun diagnostics.',
      actionType: 'profile',
      actionTarget: 'quick'
    });
  }

  // Rule 3: Corporate SSL inspection / MITM proxy
  if (tlsIssuer?.status === 'warn' || (secure?.status === 'fail' && net.environmentProxyDetected)) {
    correlations.push({
      id: 'ssl_inspection_proxy',
      severity: secure?.status === 'fail' ? 'critical' : 'warn',
      weight: secure?.status === 'fail' ? 92 : 78,
      confidence: 'high',
      category: 'network',
      i18n_key: 'triage.ssl_inspection_proxy',
      title: 'Network proxy or SSL inspection detected on Zoom traffic',
      summary: tlsIssuer?.detail || 'HTTPS/TLS failed while an environment proxy is active. SSL-inspecting proxies commonly cause Zoom sign-in failures and Error 1132.',
      evidence: [tlsIssuer?.detail, secure?.detail].filter(Boolean)
    });
    actionPlan.push({
      id: 'bypass-ssl-proxy',
      i18n_key: 'triage.action.bypass_ssl_proxy',
      title: 'Bypass SSL inspection for *.zoom.us and *.zoom.com',
      detail: 'Test on a personal hotspot to confirm, or ask IT to exempt Zoom domains from TLS decryption.',
      actionType: 'link',
      actionTarget: 'status'
    });
  }

  // Rule 4: VPN + High Latency/Jitter or UDP blocked
  const poorRealtime = ['warn', 'fail'].includes(latency?.status) || ['warn', 'fail'].includes(jitter?.status) || (quality.loss_pct || 0) > 0;
  if (net.vpnDetected && (poorRealtime || mediaUdp?.status === 'warn')) {
    const isCritical = latency?.status === 'fail' || jitter?.status === 'fail';
    correlations.push({
      id: 'vpn_realtime_degradation',
      severity: isCritical ? 'critical' : 'warn',
      weight: isCritical ? 88 : 74,
      confidence: 'high',
      category: 'network',
      i18n_key: 'triage.vpn_realtime_degradation',
      title: 'Active VPN tunnel is degrading Zoom call quality',
      summary: 'A VPN/tunnel interface is active alongside elevated latency, jitter, or blocked UDP media traffic. Routing Zoom media through a VPN causes choppy audio and disconnects.',
      evidence: [latency?.detail, jitter?.detail, mediaUdp?.detail].filter(Boolean)
    });
    actionPlan.push({
      id: 'split-tunnel-vpn',
      i18n_key: 'triage.action.split_tunnel_vpn',
      title: 'Split-tunnel Zoom or pause VPN during meetings',
      detail: 'Disconnect VPN or exempt Zoom traffic from the VPN tunnel, then run a Quick Preflight to confirm lower jitter.',
      actionType: 'profile',
      actionTarget: 'quick'
    });
  } else if (mediaUdp?.status === 'warn') {
    correlations.push({
      id: 'udp_media_blocked',
      severity: 'warn',
      weight: 68,
      confidence: 'medium',
      category: 'network',
      i18n_key: 'triage.udp_media_blocked',
      title: 'Outbound UDP media path appears restricted',
      summary: 'HTTPS works, but direct UDP/STUN to Zoom did not respond. Zoom will fall back to TCP, increasing audio/video delay.',
      evidence: [mediaUdp.detail]
    });
    actionPlan.push({
      id: 'allow-udp',
      i18n_key: 'triage.action.allow_udp',
      title: 'Allow outbound UDP ports 3478 and 8801–8810',
      detail: 'Check local firewall or router rules if you notice audio lag or frozen video.',
      actionType: 'link',
      actionTarget: 'status'
    });
  }

  // Rule 5: Bandwidth constraint
  if (bandwidth && ['warn', 'fail'].includes(bandwidth.status)) {
    correlations.push({
      id: 'low_bandwidth',
      severity: bandwidth.status === 'fail' ? 'critical' : 'warn',
      weight: bandwidth.status === 'fail' ? 84 : 62,
      confidence: 'high',
      category: 'network',
      i18n_key: 'triage.low_bandwidth',
      title: 'Download bandwidth to Zoom is below HD guidance',
      summary: bandwidth.detail,
      evidence: [bandwidth.detail]
    });
  }

  // Rule 6: Zoom missing or outdated
  if (install?.status === 'warn' || !zoom.installed) {
    correlations.push({
      id: 'zoom_not_installed',
      severity: 'warn',
      weight: 72,
      confidence: 'high',
      category: 'zoom',
      i18n_key: 'triage.zoom_not_installed',
      title: 'Zoom Workplace desktop app not detected',
      summary: 'No official Zoom desktop installation was found in standard application paths.',
      evidence: [install?.detail || 'Zoom installation not detected.']
    });
    actionPlan.push({
      id: 'download-zoom',
      i18n_key: 'triage.action.download_zoom',
      title: 'Install official Zoom Workplace',
      detail: 'Download the signed installer directly from zoom.us/download.',
      actionType: 'link',
      actionTarget: 'zoom'
    });
  } else if (update?.status === 'warn' || zoom.update?.status === 'update-available') {
    correlations.push({
      id: 'zoom_outdated',
      severity: 'warn',
      weight: 76,
      confidence: 'high',
      category: 'zoom',
      i18n_key: 'triage.zoom_outdated',
      i18n_params: { current: zoom.update?.currentVersion || '', latest: zoom.update?.latestVersion || 'latest' },
      title: `Zoom Workplace ${zoom.update?.currentVersion || ''} is behind ${zoom.update?.latestVersion || 'latest'}`,
      summary: 'Outdated Zoom clients often fail authentication or trigger Error 1132 compatibility blocks.',
      evidence: [update?.detail || 'Update available.']
    });
    actionPlan.push({
      id: 'update-zoom',
      i18n_key: 'triage.action.update_zoom',
      title: 'Install verified official Zoom update',
      detail: 'Run Standard Safe Recovery or open the signature-verified Zoom installer.',
      actionType: 'profile',
      actionTarget: 'standard'
    });
  }

  // Rule 7: Zoom running blocked repairs
  if (running?.status === 'warn' || (report.deferred || []).some(d => /meeting|running|closed/i.test(d))) {
    correlations.push({
      id: 'zoom_running_deferred',
      severity: 'warn',
      weight: 55,
      confidence: 'high',
      category: 'zoom',
      i18n_key: 'triage.zoom_running_deferred',
      title: 'Active Zoom process deferred local repairs',
      summary: 'Zoom stayed open (or an active meeting was detected), so file-level repairs were safely skipped to protect your session.',
      evidence: [running?.detail].filter(Boolean)
    });
  }

  // Rule 8: Device test failures
  const failedDevices = ['camera', 'mic', 'speaker'].filter(k => devices[k]?.status === 'fail');
  if (failedDevices.length) {
    correlations.push({
      id: 'device_hardware_failed',
      severity: 'warn',
      weight: 66,
      confidence: 'high',
      category: 'devices',
      i18n_key: 'triage.device_hardware_failed',
      i18n_params: { devices: failedDevices.join(', ') },
      title: `Local media test reported issue: ${failedDevices.join(', ')}`,
      summary: 'One or more local audio/video devices failed self-testing. Check OS privacy permissions and selected hardware.',
      evidence: failedDevices.map(k => `${k}: ${devices[k].detail}`)
    });
    if (failedDevices.includes('camera')) {
      actionPlan.push({ id: 'open-cam-privacy', i18n_key: 'triage.action.camera_privacy', title: 'Check OS Camera privacy permissions', detail: 'Ensure Zoom is permitted to access your camera.', actionType: 'link', actionTarget: 'camera' });
    }
    if (failedDevices.includes('mic')) {
      actionPlan.push({ id: 'open-mic-privacy', i18n_key: 'triage.action.mic_privacy', title: 'Check OS Microphone privacy permissions', detail: 'Ensure Zoom is permitted to access your microphone.', actionType: 'link', actionTarget: 'mic' });
    }
  }

  // Rule 9: System resource constraints
  if (memory?.status === 'warn' || storage?.status === 'warn') {
    correlations.push({
      id: 'system_resources_low',
      severity: 'warn',
      weight: 50,
      confidence: 'medium',
      category: 'system',
      i18n_key: 'triage.system_resources_low',
      title: 'Low system memory or disk space',
      summary: [memory?.status === 'warn' ? memory.detail : '', storage?.status === 'warn' ? storage.detail : ''].filter(Boolean).join(' '),
      evidence: [memory?.detail, storage?.detail].filter(Boolean)
    });
  }

  // Rule 10: Historical regression & multi-run trend correlation
  const trend = analyzeHistory(report, options.history);
  for (const reg of trend.regressions) correlations.push(reg);

  // Rank by severity first, then root-cause weight descending.
  correlations.sort((a, b) => (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) || ((b.weight || 0) - (a.weight || 0)));

  const top = correlations[0] || null;
  let primaryDiagnosis;
  let recommendedProfile = 'standard';
  let error1132Assessment;

  if (top && top.severity === 'critical') {
    primaryDiagnosis = {
      id: top.id,
      i18n_key: top.i18n_key,
      i18n_params: top.i18n_params,
      title: top.title,
      summary: top.summary,
      severity: 'critical',
      confidence: top.confidence,
      category: top.category
    };
    recommendedProfile = top.id === 'clock_skew_tls' || top.id === 'ssl_inspection_proxy' ? 'quick' : 'standard';
    error1132Assessment = 'Local connectivity or system trust issues were found. Resolve these first before escalating Error 1132 to Zoom Support.';
  } else if (top && top.severity === 'warn') {
    primaryDiagnosis = {
      id: top.id,
      i18n_key: top.i18n_key,
      i18n_params: top.i18n_params,
      title: top.title,
      summary: top.summary,
      severity: 'warn',
      confidence: top.confidence,
      category: top.category
    };
    recommendedProfile = top.id === 'zoom_outdated' ? 'standard' : 'quick';
    error1132Assessment = top.id === 'zoom_outdated'
      ? 'Updating Zoom to the latest signed release often resolves client-side 1132 sign-in errors. If 1132 persists after updating, try Deep 1132 Reset or contact Zoom Support.'
      : 'Minor local items need attention. Review the recommendations above, then retest Zoom sign-in.';
  } else {
    const repeatedClean = trend.consecutiveCleanRuns >= 2;
    primaryDiagnosis = {
      id: 'device_ready',
      i18n_key: 'triage.device_ready',
      title: 'Device, Zoom client, and network path are verified ready',
      summary: 'All measured local, TLS, clock, and network checks passed. No local fault is blocking Zoom.',
      severity: 'ok',
      confidence: 'high',
      category: 'readiness'
    };
    recommendedProfile = 'quick';
    error1132Assessment = repeatedClean
      ? `Your device and network passed cleanly across ${trend.consecutiveCleanRuns + 1} consecutive runs. Persistent Error 1132 on a repeatedly verified machine is almost certainly an account-level restriction requiring Zoom Trust & Safety review.`
      : 'Your device and network are verified healthy. If Error 1132 still appears when signing in, it is very likely an account-level restriction that only Zoom Trust & Safety can review.';
    actionPlan.push({
      id: 'copy-support-escalation',
      i18n_key: 'triage.action.copy_support',
      title: 'Copy verified summary for Zoom Support',
      detail: 'If Error 1132 persists on this clean machine, reproduce the error, click "Report to Zoom", and include your redacted diagnostic summary.',
      actionType: 'copy',
      actionTarget: 'support'
    });
    actionPlan.push({
      id: 'open-1132-kb',
      i18n_key: 'triage.action.open_1132_kb',
      title: 'Review Zoom Error 1132 guidance',
      detail: 'Open Zoom’s official KB0069762 article for account review steps.',
      actionType: 'link',
      actionTarget: 'error1132'
    });
  }

  return {
    primaryDiagnosis,
    correlations,
    recommendedProfile,
    actionPlan: actionPlan.slice(0, 4),
    error1132Assessment,
    trend: {
      baselineScore: trend.baselineScore,
      consecutiveCleanRuns: trend.consecutiveCleanRuns,
      regressionCount: trend.regressions.length
    }
  };
}

module.exports = { analyzeReport, analyzeHistory };
