@echo off
setlocal
cd /d "%~dp0"
node preview.mjs hn
if errorlevel 1 pause
