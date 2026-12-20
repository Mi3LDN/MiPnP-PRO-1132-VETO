'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ansiBanner } = require('../core/ansi-logo');
const data = require('../core/ansi-logo-data');
const strip = s => s.replace(/\x1b\[[0-9;]*m/g, '');

test('ANSI logo: block-art logo beside the ANSI Shadow wordmark in industrial white and yellow', () => {
  const wide = ansiBanner({ columns: 200, version: '3.0.0' }), lines = strip(wide).split('\n');
  assert.equal(lines.length, data.logo.length, 'one line per logo row');
  assert.ok(lines.every(l => [...l].length <= data.logo[0].length + 2 + data.brand[0].length + 2), 'fits the stated width');
  assert.match(wide, /\x1b\[38;2;236;238;242m█/, 'wordmark starts in industrial white');
  assert.match(wide, /\x1b\[38;2;253;191;15m█/, 'PRO and 1132 VETO use exact logo colour #FDBF0F');
  assert.match(wide, /▀/, 'half-block logo pixels');
  assert.match(strip(wide), /ZOOM HEALTH CHECK {2}· {2}v3\.0\.0/);
  assert.ok(data.brand.every(l => l.length === data.brand[0].length) && data.brand.length === 6);
});

test('ANSI logo: narrower terminals drop the logo, then the lettering; no colour gives plain text', () => {
  assert.equal(strip(ansiBanner({ columns: 90 })).split('\n')[0], data.brand[0]);
  assert.match(strip(ansiBanner({ columns: 60 })), /^MiPnP\+ PRO 1132 VETO\nZOOM HEALTH CHECK/);
  const plain = ansiBanner({ colour: false });
  assert.doesNotMatch(plain, /\x1b/); assert.match(plain, /███╗/);
});

test('ANSI report export opens with the ANSI logo', () => {
  const r = { run_id: 'a', started_at: '2026-12-19T00:00:00Z', finished_at: '2026-12-19T00:01:00Z', outcome: 'Ready', readiness_score: 100, checks: [], tasks: [], system: { appVersion: '3.0.0' }, zoom: {} };
  const out = require('../core/report').reportAnsi(r);
  assert.match(strip(out).split('\n')[0], /▀|▄| /);
  assert.match(strip(out), /v3\.0\.0[\s\S]*MiPnP\+ PRO 1132 VETO \| ZOOM HEALTH CHECK — DIAGNOSTIC REPORT/);
});
