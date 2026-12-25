@echo off
setlocal
cd /d "%~dp0"
node shared-preview.mjs collect
if errorlevel 1 pause
