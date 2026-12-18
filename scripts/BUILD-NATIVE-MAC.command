#!/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
printf 'Building MiPnP+ PRO v2 unsigned Mac staging installer...\n'
npm install --no-audit --no-fund
npm run install:electron
npm run check
npm run dist:mac
printf 'Installer artifacts generated in: %s/release\n' "$(pwd)"
open release
