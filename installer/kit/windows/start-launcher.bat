@echo off
rem Opens the EEM launcher (http://127.0.0.1:8181).
cd /d "%~dp0"
if exist "%~dp0EEM.exe" goto here
start "" "%LOCALAPPDATA%\Programs\EEM\EEM.exe" %*
goto end
:here
start "" "%~dp0EEM.exe" %*
:end
