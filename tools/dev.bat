@echo off
rem EEM developer tools: one front door to everything in tools\. tools\dev.bat help lists the commands,
rem tools\README.md explains each tool and its arguments. It only dispatches: every tool still runs on its own.
setlocal
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo dev: Node.js is not installed or not on PATH.
  echo   Install Node.js 22.18 or newer:  winget install OpenJS.NodeJS.LTS   ^(or https://nodejs.org^)
  exit /b 1
)
node tools\dev.cjs %*
exit /b %errorlevel%
