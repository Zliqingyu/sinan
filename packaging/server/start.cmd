@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Sinan server requires Node.js 22 or newer: https://nodejs.org/
  pause
  exit /b 1
)

node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"
if errorlevel 1 (
  echo Sinan server requires Node.js 22 or newer.
  node -v
  pause
  exit /b 1
)

set NODE_ENV=production
if not defined SINAN_VERSION set /p SINAN_VERSION=<VERSION
node server.cjs
