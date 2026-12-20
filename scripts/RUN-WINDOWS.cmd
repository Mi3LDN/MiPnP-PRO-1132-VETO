@echo off
setlocal
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo MiPnP+ PRO needs Node.js LTS for this unsigned test build.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
echo Starting MiPnP+ PRO local command center. No npm install required.
echo Keep this window open until you have finished using the application.
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 18 ? 1 : 0)" >nul 2>nul
if errorlevel 1 (
  echo MiPnP+ PRO requires Node.js 18 or later. Opening the Node.js download page.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
node browser-server.js
if errorlevel 1 pause
