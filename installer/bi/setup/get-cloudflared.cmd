@echo off
rem Thin wrapper: the logic is in get-cloudflared.ps1.
rem No argument (how the installer's last page starts it): the download runs in a hidden background process and
rem this window closes at once; the result is written to %LOCALAPPDATA%\EEM\logs\get-cloudflared.log.
rem With arguments (PowerShell style, e.g. -DryRun): visible and interactive, as before.
if "%~1"=="" (
  start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0get-cloudflared.ps1" -Quiet
  exit /b 0
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0get-cloudflared.ps1" %*
set RC=%errorlevel%
if not defined EEM_NOPAUSE pause
exit /b %RC%
