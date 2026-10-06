@echo off
REM EEM dedicated server (Windows). Reads tools\eem-server.json (next to this script),
REM or the file named by EEM_CONFIG. Start from server\eem-server.example.json.
setlocal
cd /d "%~dp0.."
if "%EEM_CONFIG%"=="" set "EEM_CONFIG=%~dp0eem-server.json"
if not exist "%EEM_CONFIG%" (
  echo [EEM] no config at %EEM_CONFIG%
  echo [EEM] copy server\eem-server.example.json to tools\eem-server.json and edit it
  exit /b 2
)
:run
node server\src\index.ts --config "%EEM_CONFIG%"
set RC=%ERRORLEVEL%
REM 0 = clean stop, 2 = refused by configuration: neither is restarted.
if "%RC%"=="0" exit /b 0
if "%RC%"=="2" exit /b 2
echo [EEM] server exited with %RC%, restarting in 5 s (Ctrl+C to stop)
timeout /t 5 /nobreak >nul
goto run
