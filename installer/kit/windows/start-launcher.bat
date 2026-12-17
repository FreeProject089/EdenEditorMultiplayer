@echo off
rem Opens the EEM app.
cd /d "%~dp0"
if exist "%~dp0EEM.exe" goto here
start "" "%LOCALAPPDATA%\Programs\EEM\EEM.exe" %*
goto end
:here
start "" "%~dp0EEM.exe" %*
:end
