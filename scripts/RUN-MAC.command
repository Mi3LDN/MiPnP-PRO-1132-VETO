#!/bin/bash
set -Eeuo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@22/bin:$PATH"
APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_ROOT"
if ! command -v node >/dev/null 2>&1 || ! node -e "process.exit(Number(process.versions.node.split('.')[0]) < 18 ? 1 : 0)" >/dev/null 2>&1; then
  MESSAGE="MiPnP+ PRO requires a functioning Node.js LTS runtime for this unsigned test build. The native installer will bundle Electron and Node. Please install Node.js LTS from nodejs.org and launch again."
  /usr/bin/osascript -e "display dialog \"$MESSAGE\" with title \"MiPnP+ PRO — 1132 VETO\" buttons {\"OK\"} default button \"OK\"" >/dev/null 2>&1 || true
  /usr/bin/open https://nodejs.org/en/download >/dev/null 2>&1 || true
  exit 1
fi
printf '\nMiPnP+ PRO — 1132 VETO %s\n' "$(node -p "require('./package.json').version")"
printf 'Launching local command center; no npm installation required.\n'
printf 'Keep this window open while using the application. Press Ctrl+C to close.\n'
exec node browser-server.js
