#!/usr/bin/env node
'use strict';
// Writes the AI-lines artwork for the app header, the website header and the website hero.
// The traces come from core/ai-lines.js, the same source the PDF reports use.   node scripts/brand/ai-lines.js
const fs = require('node:fs'), path = require('node:path');
const { aiLinesSvg } = require('../../core/ai-lines');
const root = path.join(__dirname, '..', '..');
const strip = aiLinesSvg(3200, 100, { traces: { n: 13, seed: 1132, lane: 7, loose: 7 }, stroke: 1.1, dot: 1.9, pulses: 3, slice: true });
const hero = aiLinesSvg(2400, 560, { traces: { n: 22, seed: 2026, lane: 22, loose: 9 }, stroke: 2.4, dot: 4.6, mirror: true, opacity: 0.55, pulses: 4, id: 'h' });
for (const [rel, data] of [['assets/ai-lines.svg', strip], ['website/assets/ai-lines.svg', strip], ['website/assets/ai-lines-hero.svg', hero]]) fs.writeFileSync(path.join(root, rel), data + '\n');
console.log('written');
