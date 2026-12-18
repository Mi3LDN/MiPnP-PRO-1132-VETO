#!/bin/bash
set -Eeuo pipefail

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_ROOT"

NODE_DIAG="$(mktemp -t mipnp-node-check.XXXXXX)"
trap 'rm -f "$NODE_DIAG"' EXIT

say() { printf '\nMiPnP+ PRO - 1132 VETO\n%s\n\n' "$1"; }

APP_VERSION="$(/usr/bin/sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' package.json | /usr/bin/head -n 1)"
EXPECTED_ELECTRON="$(/usr/bin/sed -n 's/^[[:space:]]*"electron":[[:space:]]*"\([^"]*\)".*/\1/p' package.json | /usr/bin/head -n 1)"
printf 'Source build: v%s | Electron: %s | Mac architecture: %s\n' "$APP_VERSION" "$EXPECTED_ELECTRON" "$(/usr/bin/uname -m)"
printf 'Application folder: %s\n' "$APP_ROOT"

probe_runtime() {
  : > "$NODE_DIAG"
  if ! node --version >/dev/null 2>"$NODE_DIAG"; then return 1; fi
  if ! npm --version >/dev/null 2>>"$NODE_DIAG"; then return 1; fi
  return 0
}

open_node_download() {
  open "https://nodejs.org/en/download" >/dev/null 2>&1 || true
}

ensure_runtime() {
  local node_bin brew_prefix answer
  node_bin="$(command -v node 2>/dev/null || true)"
  brew_prefix=""
  if command -v brew >/dev/null 2>&1; then brew_prefix="$(brew --prefix 2>/dev/null || true)"; fi
  if probe_runtime; then return 0; fi

  if [[ -n "$node_bin" ]]; then
    say "Node.js was found but cannot start. This is a local development-runtime problem, not a Zoom repair operation."
    if [[ -s "$NODE_DIAG" ]]; then cat "$NODE_DIAG"; printf '\n'; fi
    case "$node_bin" in
      "$brew_prefix"/*)
        if [[ -n "$brew_prefix" ]]; then
          read -r -p "Repair Homebrew Node.js and simdjson? [y/N] " answer
          if [[ "$answer" =~ ^[Yy]$ ]]; then
            brew reinstall simdjson || true
            brew reinstall node || { open_node_download; return 1; }
            hash -r
            if probe_runtime; then return 0; fi
          fi
        fi
        ;;
    esac
    open_node_download
    return 1
  fi

  say "Node.js LTS is required for this source build. The eventual packaged installer will include its own runtime."
  if [[ -n "$brew_prefix" ]]; then
    read -r -p "Install Node.js LTS with Homebrew now? [y/N] " answer
    if [[ "$answer" =~ ^[Yy]$ ]]; then
      brew install node
      hash -r
      if probe_runtime; then return 0; fi
    fi
  fi
  open_node_download
  return 1
}

if ! ensure_runtime; then
  printf '\nLauncher stopped safely. No MiPnP+ PRO application files were changed.\n'
  read -r -p "Press Return to close..." _ || true
  exit 1
fi

INSTALLED_ELECTRON="$(node -p "require('./node_modules/electron/package.json').version" 2>/dev/null || true)"
if [[ "$INSTALLED_ELECTRON" != "$EXPECTED_ELECTRON" ]] || [[ ! -x "node_modules/.bin/electron" ]]; then
  say "Installing or updating application dependencies..."
  rm -rf node_modules
  npm install --no-audit --no-fund
fi

if [[ ! -f "node_modules/electron/package.json" ]] || [[ ! -x "node_modules/.bin/electron" ]]; then
  say "Electron's npm package did not install correctly. Check the npm output and network connection."
  exit 1
fi

say "Preparing the native Electron runtime for this Mac..."
if [[ ! -x "node_modules/.bin/install-electron" ]]; then
  say "The pinned Electron package is missing its install-electron helper. Dependencies may be incomplete."
  printf 'Expected Electron: %s\n' "$EXPECTED_ELECTRON"
  printf 'Installed Electron: %s\n' "$(node -p "require('./node_modules/electron/package.json').version" 2>/dev/null || true)"
  exit 1
fi
if ! npm run install:electron; then
  say "Electron's native download or extraction failed. The detailed error above identifies the failing step."
  printf 'Electron download cache: %s\n' "$HOME/Library/Caches/electron"
  printf 'Check access to GitHub Releases and available disk space, then rerun this launcher.\n'
  exit 1
fi

ELECTRON_BIN="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [[ ! -x "$ELECTRON_BIN" ]]; then
  say "Electron's native Mac executable is still missing after runtime preparation."
  printf 'Node: '; node --version
  printf 'npm: '; npm --version
  printf 'Electron package: '; node -p "require('./node_modules/electron/package.json').version"
  printf 'Electron install cache: %s\n' "$HOME/Library/Caches/electron"
  printf 'Check network access to GitHub Releases and rerun this launcher.\n'
  exit 1
fi

say "Starting MiPnP+ PRO - 1132 VETO..."
npm start
