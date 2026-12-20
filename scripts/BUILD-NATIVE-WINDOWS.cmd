@echo off
setlocal
cd /d "%~dp0\.."
call npm install --no-audit --no-fund
if errorlevel 1 exit /b 1
call npm run install:electron
if errorlevel 1 exit /b 1
call npm run check
if errorlevel 1 exit /b 1
call npm run dist:win
if errorlevel 1 exit /b 1
explorer release
