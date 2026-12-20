@echo off
setlocal
cd /d "%~dp0\.."
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 18 ? 1 : 0)" >nul 2>nul
if errorlevel 1 (
  echo MiPnP+ PRO requires Node.js 18 or later. Opening the Node.js download page.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
node cli.js --open-report
pause
