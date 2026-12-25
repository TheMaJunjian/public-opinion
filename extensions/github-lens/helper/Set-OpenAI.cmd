@echo off
powershell.exe -NoProfile -STA -File "%~dp0Set-OpenAI.ps1"
if errorlevel 1 pause
