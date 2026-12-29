'use strict';
/** Root-Cause Triage HTML builder with structured i18n key support and historical trend badges. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ui-helpers'));
  else root.VetoTriageRenderer = factory(root.VetoUiHelpers);
})(typeof self !== 'undefined' ? self : this, function (helpers) {
  const escapeHTML = helpers?.escapeHTML || (v => String(v ?? ''));

  function resolveText(L, item, field) {
    if (!item) return '';
    if (field === 'title' && item.i18n_key && typeof L?.k === 'function') {
      return L.k(item.i18n_key, item.title, item.i18n_params);
    }
    const raw = item[field] || '';
    return typeof L?.tr === 'function' ? L.tr(raw) : raw;
  }

  function renderTriageHtml(triage, L) {
    if (!triage?.primaryDiagnosis) return '';
    const p = triage.primaryDiagnosis;
    const t = typeof L?.t === 'function' ? L.t.bind(L) : s => s;
    const tr = typeof L?.tr === 'function' ? L.tr.bind(L) : s => s;
    const trendNote = triage.trend?.baselineScore != null
      ? ` · ${escapeHTML(t('Baseline {0}/100', triage.trend.baselineScore))}`
      : '';
    const actionsHtml = (triage.actionPlan || []).map(a =>
      `<button type="button" class="secondary" data-action-type="${escapeHTML(a.actionType || '')}" data-action-target="${escapeHTML(a.actionTarget || '')}">${escapeHTML(resolveText(L, a, 'title'))}</button>`
    ).join('');
    return `<div class="triage-head"><span class="triage-kicker">${escapeHTML(t('Root-Cause Triage'))}</span>`
      + `<span class="triage-conf">${escapeHTML(t('Confidence: {0}', p.confidence || 'high'))}${trendNote}</span></div>`
      + `<div class="triage-title ${escapeHTML(p.severity || 'ok')}">${escapeHTML(resolveText(L, p, 'title'))}</div>`
      + `<div class="triage-summary">${escapeHTML(tr(p.summary))}</div>`
      + (triage.error1132Assessment ? `<div class="triage-1132"><strong>Error 1132:</strong> ${escapeHTML(tr(triage.error1132Assessment))}</div>` : '')
      + (actionsHtml ? `<div class="triage-actions">${actionsHtml}</div>` : '');
  }

  return { renderTriageHtml, resolveText };
});
