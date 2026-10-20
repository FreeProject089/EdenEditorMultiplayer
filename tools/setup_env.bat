@echo off
REM Create .env from .env.example with a random admin token, only if .env is missing.
REM   tools\setup_env.bat           -> .env at the repository root (server, launcher)
REM   tools\setup_env.bat deploy    -> deploy\.env (Docker)
REM Never overwrites an existing file. .env is git-ignored. Only 4 characters of the token are shown.
setlocal
cd /d "%~dp0.."
node tools\setup_env.cjs %1
exit /b %ERRORLEVEL%
