#!/usr/bin/env node
'use strict';
// Verifies that locally bundled OFL WOFF2 font assets (Share Tech Mono & Barlow Condensed)
// exist for both desktop renderer packaging and the static website.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REQUIRED = [
  'ShareTechMono-Regular.woff2',
  'BarlowCondensed-Regular.woff2',
  'BarlowCondensed-Medium.woff2',
  'BarlowCondensed-SemiBold.woff2',
  'BarlowCondensed-Bold.woff2'
];

for (const dir of [path.join(ROOT, 'assets', 'fonts'), path.join(ROOT, 'website', 'assets', 'fonts')]) {
  for (const file of REQUIRED) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full) || fs.statSync(full).size < 1000) {
      throw new Error(`Missing or invalid bundled font asset: ${path.relative(ROOT, full)}`);
    }
  }
}

console.log('Verified bundled Share Tech Mono and Barlow Condensed WOFF2 font assets.');
