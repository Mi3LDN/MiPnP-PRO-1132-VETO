'use strict';
// The release workflow passes signing secrets as env vars. When a secret isn't set, GitHub passes an
// EMPTY string, and electron-builder then treats CSC_LINK="" as a file path (the project folder) and
// fails with "... not a file". The unsigned branch must clear those variables before packaging.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'build.yml'), 'utf8');

function stepScript(name) {
  const at = yml.indexOf(`- name: ${name}`);
  assert.ok(at >= 0, `step "${name}" not found`);
  const rest = yml.slice(at);
  const run = rest.match(/\n(\s+)run: \|\n([\s\S]*?)(?=\n\s*- (?:name|uses):|\n\S|$)/);
  assert.ok(run, `no run block in "${name}"`);
  const indent = run[2].match(/^\s*/)[0].length;
  return run[2].split('\n').map(l => l.slice(indent)).join('\n');
}

function runWithEmptySecrets(script) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-npm-'));
  // Stand-in for npm: records whether the signing variables reach the packager, and their values.
  fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\necho "CSC_LINK=${CSC_LINK+set:[$CSC_LINK]} CSC_KEY_PASSWORD=${CSC_KEY_PASSWORD+set:[$CSC_KEY_PASSWORD]} ARGS=$*"\n', { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: bin, CSC_LINK: '', CSC_KEY_PASSWORD: '', APPLE_API_KEY: '', APPLE_API_KEY_ID: '', APPLE_API_ISSUER: '' };
  const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('unsigned macOS release build does not pass empty signing variables to the packager', () => {
  const out = runWithEmptySecrets(stepScript('macOS (signed + notarised when secrets are present)'));
  assert.match(out, /ARGS=run dist:mac/);
  assert.match(out, /CSC_LINK= /, `empty CSC_LINK reached electron-builder:\n${out}`);
  assert.match(out, /CSC_KEY_PASSWORD= /, out);
});

test('unsigned Windows release build does not pass empty signing variables to the packager', () => {
  const out = runWithEmptySecrets(stepScript('Windows (signed when a signing method is configured)'));
  assert.match(out, /ARGS=run dist:win/);
  assert.match(out, /CSC_LINK= /, `empty CSC_LINK reached electron-builder:\n${out}`);
  assert.match(out, /CSC_KEY_PASSWORD= /, out);
});
