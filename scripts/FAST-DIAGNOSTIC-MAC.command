#!/bin/bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v node >/dev/null 2>&1 || ! node --version >/dev/null 2>&1; then
  printf 'Node.js is not working. Repair the development runtime or use the self-contained native build.\n'
  exit 1
fi
node cli.js --open-report
