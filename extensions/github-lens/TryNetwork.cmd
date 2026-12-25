@echo off
setlocal
cd /d "%~dp0"
node network-preview.mjs
if errorlevel 1 pause
