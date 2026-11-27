@echo off
setlocal
cd /d "%~dp0"

set "NODE_BIN=node"
if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"

"%NODE_BIN%" -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"
if errorlevel 1 (
  echo Sinan server requires Node.js 22 or newer: https://nodejs.org/
  pause
  exit /b 1
)

set NODE_ENV=production
if exist "%~dp0VERSION" set /p SINAN_VERSION=<VERSION
"%NODE_BIN%" server.cjs
