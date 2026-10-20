@echo off
rem Thin wrapper: the logic is in finish-setup.ps1. Arguments pass through (PowerShell style, e.g. -Quiet).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0finish-setup.ps1" %*
set RC=%errorlevel%
if not defined EEM_NOPAUSE pause
exit /b %RC%
