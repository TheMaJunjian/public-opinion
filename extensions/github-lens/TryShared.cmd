@echo off
setlocal
cd /d "%~dp0"
node shared-preview.mjs
if errorlevel 1 pause
