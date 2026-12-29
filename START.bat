@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_portal.ps1"
if errorlevel 1 pause
