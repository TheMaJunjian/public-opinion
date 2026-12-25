@echo off
setlocal
cd /d "%~dp0"
node --version >nul 2>&1
if errorlevel 1 (
 echo Install Node.js 22 or later, then try again.
 pause
 exit /b 1
)
node server.mjs
if errorlevel 1 pause
