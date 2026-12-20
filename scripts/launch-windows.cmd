@echo off
setlocal
cd /d "%~dp0\.."
where node >nul 2>nul
if errorlevel 1 goto missing
where npm >nul 2>nul
if errorlevel 1 goto missing
node --version >nul 2>nul
if errorlevel 1 goto broken
REM npm is npm.cmd on Windows: without CALL, control would not return to this script.
call npm --version >nul 2>nul
if errorlevel 1 goto broken
for /f %%V in ('node -p "require('./package.json').version"') do set "APP_VERSION=%%V"
for /f %%V in ('node -p "require('./package.json').devDependencies.electron"') do set "EXPECTED_ELECTRON=%%V"
echo MiPnP+ PRO - 1132 VETO v%APP_VERSION% ^| Electron %EXPECTED_ELECTRON%
echo Application folder: %CD%
if not exist "node_modules\electron\package.json" goto install
if not exist "node_modules\.bin\electron.cmd" goto install
node -e "process.exit(require('./node_modules/electron/package.json').version===require('./package.json').devDependencies.electron?0:1)"
if errorlevel 1 goto install
goto prepare
:install
 echo Installing application dependencies...
 if exist "node_modules" rmdir /s /q "node_modules"
 call npm install --no-audit --no-fund
 if errorlevel 1 goto failed
 if not exist "node_modules\electron\package.json" goto failed
 if not exist "node_modules\.bin\electron.cmd" goto failed
:prepare
 echo Preparing the native Electron runtime for Windows...
 if not exist "node_modules\.bin\install-electron.cmd" goto electronmissing
 call npm run install:electron
 if errorlevel 1 goto electronmissing
 if not exist "node_modules\electron\dist\electron.exe" goto electronmissing
:start
call npm start
exit /b %errorlevel%
:missing
 echo Node.js LTS is required to run this source build. The packaged installer includes its own runtime.
 where winget >nul 2>nul
 if errorlevel 1 goto website
 set /p ANSWER=Install Node.js LTS via winget? [y/N]: 
 if /I "%ANSWER%"=="y" (
   winget install --id OpenJS.NodeJS.LTS --exact --source winget
   echo Close and reopen this script after Node.js installation.
   pause
   exit /b 0
 )
 goto website
:broken
 echo Node.js or npm is installed but cannot start correctly.
 echo Repair or reinstall Node.js LTS from the official installer, then run this launcher again.
:website
 start "" "https://nodejs.org/en/download"
 exit /b 1
:electronmissing
 echo Electron could not prepare its native runtime. Check the download output and access to GitHub Releases.
 pause
 exit /b 1
:failed
 echo Dependency installation failed; check your network connection and available disk space.
 pause
 exit /b 1
