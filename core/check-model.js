'use strict';
/** Shared diagnostic check factory to avoid circular dependencies between diagnostics, network-quality, and media-probes. */

function check(id, name, status, detail, recommendation = '', category = 'system', meta = undefined) {
  const out = { id, name, status, detail, recommendation, category, testedAt: new Date().toISOString() };
  if (meta) out.meta = meta;
  return out;
}

module.exports = { check };
