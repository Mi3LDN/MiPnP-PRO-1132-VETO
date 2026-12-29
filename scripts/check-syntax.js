#!/usr/bin/env node
'use strict';
// Syntax-checks every JavaScript file in the app (no dependencies needed).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dirs = ['.', 'core', 'renderer', 'renderer/modules', 'browser-extension/chromium', 'website', 'scripts'];
let n = 0;
for (const d of dirs) for (const f of fs.readdirSync(path.join(root, d))) {
  if (!f.endsWith('.js')) continue;
  execFileSync(process.execPath, ['--check', path.join(root, d, f)], { stdio: 'inherit' }); n++;
}
console.log(`Syntax OK: ${n} files`);
