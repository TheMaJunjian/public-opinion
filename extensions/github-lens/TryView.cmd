@echo off
setlocal
cd /d "%~dp0"
node preview.mjs view
if errorlevel 1 pause
