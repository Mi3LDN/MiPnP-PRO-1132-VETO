'use strict';
/** Shared UI formatting, escaping, and profile preset helpers (UMD: works in Electron, browser, and Node tests). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VetoUiHelpers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const AUTOMATION_NAMES = Object.freeze({
    devices: 'Automated device check',
    closeZoom: 'Close Zoom',
    updates: 'Zoom updates',
    cache: 'Cache refresh',
    deep: 'Advanced state refresh',
    launch: 'Start Zoom'
  });

  const PROFILE_PRESETS = Object.freeze({
    quick: Object.freeze({ closeZoom: false, endMeeting: false, updates: false, cache: false, deep: false, launch: false, devices: false }),
    standard: Object.freeze({ closeZoom: true, endMeeting: false, updates: true, cache: true, deep: false, launch: true, devices: true }),
    deep: Object.freeze({ closeZoom: true, endMeeting: false, updates: true, cache: true, deep: true, launch: true, devices: true })
  });

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, x => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[x]));
  }

  // One colour rule everywhere: 100 green, 75-99 amber, below 75 red.
  function toneFor(score) {
    return (score === null || score === undefined || Number.isNaN(score))
      ? 'none'
      : score >= 100 ? 'pass' : score >= 75 ? 'warn' : 'fail';
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function formatDownloadProgress(info = {}) {
    const version = info.version ? `Zoom ${info.version}` : 'Zoom installer';
    if (info.status === 'downloading') {
      if (Number.isFinite(info.pct)) {
        const sizeNote = info.total ? ` (${formatBytes(info.received)} / ${formatBytes(info.total)})` : '';
        return `Downloading verified ${version}: ${info.pct}%${sizeNote}`;
      }
      if (info.received) return `Downloading verified ${version}: ${formatBytes(info.received)}`;
      return `Downloading verified ${version}…`;
    }
    if (info.status === 'opened') return `Verified ${version} installer opened.`;
    if (info.status === 'deferred') return `Verified ${version} installer staged; waiting for Zoom to close.`;
    if (info.status === 'failed') return `Zoom update failed: ${info.message || 'unknown error'}`;
    return '';
  }

  return { AUTOMATION_NAMES, PROFILE_PRESETS, escapeHTML, toneFor, formatBytes, formatDownloadProgress };
});
