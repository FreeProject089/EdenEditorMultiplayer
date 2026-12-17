@echo off
setlocal EnableExtensions
rem Reverses install.bat: removes <Arma 3>\@EEM (only if it is ours: it holds mod.cpp), the program
rem files, the shortcuts and the Add/Remove Programs entry. Keeps your server data and admin.token.
if not defined EEM_STATE set "EEM_STATE=%LOCALAPPDATA%\EEM"
set "LOG=%EEM_STATE%\install.log"
set "ARMA=" & set "DEST=" & set "SMDIR=" & set "DKDIR=" & set "NOMOD=1"
if not exist "%EEM_STATE%\install.txt" echo Nothing to uninstall: %EEM_STATE%\install.txt not found. & exit /b 1
for /f "usebackq tokens=1,* delims==" %%A in ("%EEM_STATE%\install.txt") do set "%%A=%%B"
>> "%LOG%" echo ---- uninstall %DATE% %TIME%
if "%NOMOD%"=="1" goto skipmod
if not exist "%ARMA%\@EEM\mod.cpp" goto skipmod
rmdir /s /q "%ARMA%\@EEM"
echo Removed %ARMA%\@EEM
>> "%LOG%" echo removed %ARMA%\@EEM
:skipmod
if exist "%SMDIR%\EEM Launcher.lnk" del /q "%SMDIR%\EEM Launcher.lnk"
if exist "%SMDIR%\EEM.lnk" del /q "%SMDIR%\EEM.lnk"
if exist "%SMDIR%\EEM Server (host a session).lnk" del /q "%SMDIR%\EEM Server (host a session).lnk"
if exist "%SMDIR%\Uninstall EEM.lnk" del /q "%SMDIR%\Uninstall EEM.lnk"
if exist "%SMDIR%" rmdir "%SMDIR%" 2>nul
if exist "%DKDIR%\EEM Launcher.lnk" del /q "%DKDIR%\EEM Launcher.lnk"
if exist "%DKDIR%\EEM.lnk" del /q "%DKDIR%\EEM.lnk"
>> "%LOG%" echo shortcuts removed
if not "%EEM_NO_REG%"=="1" "%SystemRoot%\System32\reg.exe" delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM" /f >nul 2>&1
if exist "%DEST%\EEM.exe" del /q "%DEST%\EEM.exe"
if exist "%DEST%\eem-server.exe" del /q "%DEST%\eem-server.exe"
if exist "%DEST%\eem.ico" del /q "%DEST%\eem.ico"
if exist "%DEST%\setup\cloudflared.json" del /q "%DEST%\setup\cloudflared.json"
if exist "%DEST%\setup" rmdir "%DEST%\setup" 2>nul
if exist "%DEST%\cli\eem.exe" del /q "%DEST%\cli\eem.exe"
if exist "%DEST%\cli" rmdir "%DEST%\cli" 2>nul
>> "%LOG%" echo program files removed from %DEST%
del /q "%EEM_STATE%\install.txt"
rem this script may be the copy inside DEST: delete it (and the folder) a moment later, from a detached cmd
start "" /b cmd /c ping -n 3 127.0.0.1 ^>nul ^& del /q "%DEST%\uninstall.bat" ^& rmdir "%DEST%"
echo EEM uninstalled. Log: %LOG%
exit /b 0
