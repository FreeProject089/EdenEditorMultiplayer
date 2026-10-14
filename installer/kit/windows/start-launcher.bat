@echo off
rem Opens the EEM launcher (http://127.0.0.1:8181).
cd /d "%~dp0"
if exist "%~dp0eem-launcher.exe" goto here
start "" "%LOCALAPPDATA%\Programs\EEM\eem-launcher.exe" %*
goto end
:here
start "" "%~dp0eem-launcher.exe" %*
:end
