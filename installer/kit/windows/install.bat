@echo off
setlocal EnableExtensions
rem EEM per-user installer. No administrator rights needed.
rem   install.bat [/ARMA "D:\Games\Arma 3"] [/DEST "dir"] [/NOSHORTCUTS] [/NODESKTOP] [/Q] [/NOMOD]
rem   A desktop shortcut "EEM" (with the EEM icon) is created unless /NODESKTOP or /NOSHORTCUTS.
rem   /ARMA  Arma 3 folder (the one with arma3_x64.exe); otherwise found automatically, or asked
rem   /DEST  where the launcher and server go (default %LOCALAPPDATA%\Programs\EEM)
rem   /Q     quiet: never ask, fail instead
rem Environment hooks (tests): EEM_STATE, EEM_DEST, EEM_SHORTCUTS_DIR, EEM_DESKTOP_DIR, EEM_NO_REG=1
set "HERE=%~dp0"
rem helpers by full path: a bare name is looked up in the current folder first
set "SYS=%SystemRoot%\System32"
rem (unquoted inside for /f below: cmd /c would strip the outer quotes; %SystemRoot% has no spaces)
set "ARMA="
set "DEST="
set "QUIET=0"
set "NOSC=0"
set "DESK=1"
set "NOMOD=0"
set "ACCEPT=0"
:args
if "%~1"=="" goto argsdone
if /i "%~1"=="/ARMA" set "ARMA=%~2" & shift & shift & goto args
if /i "%~1"=="/DEST" set "DEST=%~2" & shift & shift & goto args
if /i "%~1"=="/Q" set "QUIET=1" & shift & goto args
if /i "%~1"=="/NOSHORTCUTS" set "NOSC=1" & shift & goto args
if /i "%~1"=="/DESKTOP" set "DESK=1" & shift & goto args
if /i "%~1"=="/NODESKTOP" set "DESK=0" & shift & goto args
if /i "%~1"=="/NOMOD" set "NOMOD=1" & shift & goto args
if /i "%~1"=="/ACCEPT" set "ACCEPT=1" & shift & goto args
if "%~1"=="/?" goto usage
if /i "%~1"=="/HELP" goto usage
echo Unknown option: %~1
goto usage
:argsdone

rem ---- 0. the terms: never assumed. /ACCEPT says you read docs\legal\TERMS.md and PRIVACY.md (FR: *_FR.md) and LICENSE.
if "%ACCEPT%"=="1" goto accepted
if "%QUIET%"=="1" echo ERROR: /Q needs /ACCEPT ^(you accept the Terms of Use and Privacy Policy in docs\legal^). & exit /b 11
echo EEM Terms of Use and Privacy Policy ^(template texts, not legal advice^): "%HERE%..\docs\legal\TERMS.md" and PRIVACY.md ^(FR: TERMS_FR.md, PRIVACY_FR.md^), and "%HERE%..\LICENSE" ^(GNU GPL v3.0^).
echo In short: self-hosted, no telemetry, session hosts see your name and IP, other members' edits can run scripts in your game, no warranty, not affiliated with Bohemia Interactive.
set "ACCEPTANS="
set /p "ACCEPTANS=Type Y to accept and continue: "
if /i not "%ACCEPTANS%"=="Y" echo Not accepted: nothing was installed. & exit /b 11
:accepted

if not defined EEM_STATE set "EEM_STATE=%LOCALAPPDATA%\EEM"
if not defined DEST set "DEST=%EEM_DEST%"
if not defined DEST set "DEST=%LOCALAPPDATA%\Programs\EEM"
if not exist "%EEM_STATE%" mkdir "%EEM_STATE%"
set "LOG=%EEM_STATE%\install.log"
call :log "---- install %DATE% %TIME% (from %HERE%)"

if not exist "%HERE%mod\@EEM\mod.cpp" echo ERROR: mod\@EEM is missing next to install.bat. Extract the whole zip first. & call :log "mod folder missing" & exit /b 2

rem ---- 1. the Arma 3 folder
if "%NOMOD%"=="1" goto armadone
if defined ARMA goto armacheck
set "FINDARGS="
if not "%QUIET%"=="1" set "FINDARGS=-Choose"
for /f "usebackq delims=" %%A in (`%SYS%\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%HERE%find-arma.ps1" %FINDARGS%`) do set "ARMA=%%A"
if defined ARMA call :log "Arma 3 found: %ARMA%"
:armacheck
if defined ARMA if exist "%ARMA%\arma3_x64.exe" goto armadone
if "%QUIET%"=="1" goto noarma
if defined ARMA echo arma3_x64.exe not found in "%ARMA%".
if not defined ARMA echo Arma 3 was not found automatically.
set "ARMA="
set /p "ARMA=Type the Arma 3 folder (the one with arma3_x64.exe), or press Enter to skip the mod: "
if not defined ARMA goto skipmod
set "ARMA=%ARMA:"=%"
goto armacheck
:noarma
echo ERROR: Arma 3 not found. Pass /ARMA "path" or /NOMOD.
call :log "Arma 3 not found (quiet)"
exit /b 3
:skipmod
set "NOMOD=1"
:armadone

rem ---- 2. the mod
if "%NOMOD%"=="1" goto moddone
if exist "%ARMA%\@EEM\mod.cpp" rmdir /s /q "%ARMA%\@EEM"
"%SYS%\xcopy.exe" "%HERE%mod\@EEM" "%ARMA%\@EEM\" /E /I /Y /Q >nul
if errorlevel 1 echo ERROR: could not copy @EEM into "%ARMA%". Is the folder writable? & call :log "copy @EEM failed" & exit /b 4
echo Mod installed: %ARMA%\@EEM
call :log "mod -> %ARMA%\@EEM"
:moddone

rem ---- 3. launcher and server
rem An EEM.exe still running keeps serving its OLD pages and blocks the copy: stop it, drop old binaries and the
rem browser caches of the app window, so an upgrade really shows the new version.
if not "%EEM_NO_REG%"=="1" "%SYS%\taskkill.exe" /im EEM.exe /f >nul 2>nul
if exist "%DEST%\eem-launcher.exe" del /q "%DEST%\eem-launcher.exe"
if exist "%DEST%\eem-launcher-win-x64.exe" del /q "%DEST%\eem-launcher-win-x64.exe"
for %%D in ("Cache" "Code Cache" "GPUCache" "Service Worker" "Default\Cache" "Default\Code Cache" "Default\GPUCache" "Default\Service Worker") do if exist "%LOCALAPPDATA%\EEM\app-profile\%%~D" rmdir /s /q "%LOCALAPPDATA%\EEM\app-profile\%%~D"
if exist "%LOCALAPPDATA%\EEM\app-profile\.eem-build" del /q "%LOCALAPPDATA%\EEM\app-profile\.eem-build"
if not exist "%DEST%" mkdir "%DEST%"
copy /Y "%HERE%EEM.exe" "%DEST%\" >nul
if errorlevel 1 echo ERROR: could not write to "%DEST%". Is EEM.exe running? & call :log "copy exe failed" & exit /b 5
copy /Y "%HERE%eem-server.exe" "%DEST%\" >nul
rem the tunnel pin goes to setup\ next to EEM.exe (the app and the game's extension read it there); the command line to cli\
if not exist "%DEST%\setup" mkdir "%DEST%\setup"
copy /Y "%HERE%setup\cloudflared.json" "%DEST%\setup\" >nul
if not exist "%DEST%\cli" mkdir "%DEST%\cli"
copy /Y "%HERE%cli\eem.exe" "%DEST%\cli\" >nul
rem what the 0.6 app (Tauri shell + Node sidecar) left next to EEM.exe
if exist "%DEST%\runtime" rmdir /s /q "%DEST%\runtime"
if exist "%DEST%\launcher" rmdir /s /q "%DEST%\launcher"
if exist "%DEST%\eem-launcher.js" del /q "%DEST%\eem-launcher.js"
copy /Y "%HERE%eem.ico" "%DEST%\" >nul
copy /Y "%HERE%uninstall.bat" "%DEST%\" >nul
echo Program files: %DEST%
call :log "programs -> %DEST%"

rem ---- 4. shortcuts
set "SMDIR=%EEM_SHORTCUTS_DIR%"
if not defined SMDIR set "SMDIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\EEM"
set "DKDIR=%EEM_DESKTOP_DIR%"
if not defined DKDIR set "DKDIR=%USERPROFILE%\Desktop"
if "%NOSC%"=="1" goto scdone
set "LARGS="
if "%NOMOD%"=="0" set "LARGS=--arma ""%ARMA%\arma3_x64.exe"""
"%SYS%\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%HERE%make-shortcut.ps1" -Link "%SMDIR%\EEM.lnk" -Target "%DEST%\EEM.exe" -Arguments "%LARGS%" -Icon "%DEST%\eem.ico" -WorkDir "%DEST%"
"%SYS%\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%HERE%make-shortcut.ps1" -Link "%SMDIR%\EEM Server (host a session).lnk" -Target "%DEST%\eem-server.exe" -Arguments "--host" -Icon "%DEST%\eem.ico" -WorkDir "%DEST%"
"%SYS%\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%HERE%make-shortcut.ps1" -Link "%SMDIR%\Uninstall EEM.lnk" -Target "%DEST%\uninstall.bat" -Icon "%DEST%\eem.ico" -WorkDir "%DEST%"
call :log "shortcuts -> %SMDIR%"
echo Start menu: %SMDIR%
if exist "%DKDIR%\EEM Launcher.lnk" del /q "%DKDIR%\EEM Launcher.lnk"
if "%DESK%"=="1" "%SYS%\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%HERE%make-shortcut.ps1" -Link "%DKDIR%\EEM.lnk" -Target "%DEST%\EEM.exe" -Arguments "%LARGS%" -Icon "%DEST%\eem.ico" -WorkDir "%DEST%"
if "%DESK%"=="1" call :log "shortcut -> %DKDIR%"
:scdone

rem ---- 5. what uninstall.bat needs
> "%EEM_STATE%\install.txt" echo ARMA=%ARMA%
>> "%EEM_STATE%\install.txt" echo NOMOD=%NOMOD%
>> "%EEM_STATE%\install.txt" echo DEST=%DEST%
>> "%EEM_STATE%\install.txt" echo SMDIR=%SMDIR%
>> "%EEM_STATE%\install.txt" echo DKDIR=%DKDIR%
if "%EEM_NO_REG%"=="1" goto regdone
"%SYS%\reg.exe" add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM" /v DisplayName /d "EEM - Eden Editor Multiplayer" /f >nul
"%SYS%\reg.exe" add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM" /v DisplayIcon /d "%DEST%\eem.ico" /f >nul
"%SYS%\reg.exe" add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM" /v UninstallString /d "\"%DEST%\uninstall.bat\"" /f >nul
"%SYS%\reg.exe" add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM" /v Publisher /d "EEM" /f >nul
:regdone
call :log "done"
echo.
echo EEM installed. Log: %LOG%
echo Start Arma 3 WITHOUT BattlEye (the mod is not signed). Never share admin.token.
exit /b 0

:usage
echo Usage: install.bat [/ARMA "folder"] [/DEST "folder"] [/NOSHORTCUTS] [/NODESKTOP] [/NOMOD] [/Q] [/ACCEPT]
exit /b 1

:log
>> "%LOG%" echo %~1
exit /b 0
