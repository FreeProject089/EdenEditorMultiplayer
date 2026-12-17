@echo off
REM EEM dedicated server (Windows), from a source checkout. Reads tools\eem-server.json (next to this
REM script), or the file named by EEM_CONFIG. Start from server-rs\packaging\eem-server.example.json.
REM The server is the Rust one: build it first with `cargo build --release` in server-rs.
setlocal
cd /d "%~dp0.."
if "%EEM_CONFIG%"=="" set "EEM_CONFIG=%~dp0eem-server.json"
if not exist "%EEM_CONFIG%" (
  echo [EEM] no config at %EEM_CONFIG%
  echo [EEM] copy server-rs\packaging\eem-server.example.json to tools\eem-server.json and edit it
  exit /b 2
)
set "EEM_SERVER_EXE=%~dp0..\server-rs\target\release\eem-server.exe"
if not exist "%EEM_SERVER_EXE%" (
  echo [EEM] no server at %EEM_SERVER_EXE%
  echo [EEM] build it: cd server-rs ^&^& cargo build --release
  exit /b 2
)
:run
"%EEM_SERVER_EXE%" --dedicated --config "%EEM_CONFIG%"
set RC=%ERRORLEVEL%
REM 0 = clean stop, 2 = refused by configuration: neither is restarted.
if "%RC%"=="0" exit /b 0
if "%RC%"=="2" exit /b 2
echo [EEM] server exited with %RC%, restarting in 5 s (Ctrl+C to stop)
timeout /t 5 /nobreak >nul
goto run
