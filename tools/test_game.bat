@echo off
REM ===========================================================================
REM  EEM - build the test mod, launch Arma 3 in Eden, wait for the verdict.
REM
REM    tools\test_game.bat                      build @EEM-TEST, install, launch,
REM                                             wait for "DONE pass=", exit 0/1
REM    tools\test_game.bat --no-build           skip the build (reuse what is installed)
REM    tools\test_game.bat --timeout 600        seconds to wait for DONE (default 900)
REM    tools\test_game.bat --isolate            private profile + RPT, not your own
REM    tools\test_game.bat --keep-open          leave Arma running afterwards
REM    tools\test_game.bat --verbose            echo [EEM-AT] lines while waiting
REM    tools\test_game.bat --dry-run            print what would run, launch nothing
REM
REM  WHAT IT DOES
REM    1. tools\build.bat --test     builds @EEM (production) and @EEM-TEST (the
REM                                  autotest armed) and installs BOTH next to
REM                                  Arma, then compares built and installed sizes:
REM                                  a stale install would test yesterday's code.
REM    2. launches Arma with         -mod=@EEM-TEST -noSplash -skipIntro
REM                                  -world=empty -editor -noPause -window
REM                                  -showScriptErrors
REM         -editor + -world=empty    straight into 3DEN: no main menu, island
REM                                  selector or world composition screen, so
REM                                  nothing to click and no focus to lose.
REM         -noSplash -skipIntro      skip the splash and intro videos.
REM         -showScriptErrors         surface errors on screen as well as in the RPT.
REM         (-noLogs is NOT passed:  the RPT is the verdict channel.)
REM    3. tails the newest RPT until the autotest prints  DONE pass=N fail=N skip=N
REM       (tools\rpt_wait.cjs), prints that line, and kills the game.
REM
REM  EXIT CODE  0 = DONE with fail=0 AND no engine script error in the RPT.
REM             1 = anything else: a failing check, engine errors, a timeout,
REM                 Arma exiting early, a build failure. The reason is printed.
REM
REM  WHY IT DOES NOT START THE EEM SERVER
REM    The autotest is hermetic: docs\TESTING.md, "run with no EEM server
REM    listening - a live server perturbs the synthetic-op suite". AT17 (the pair
REM    test) therefore SKIPs; run it separately with tests\eden_pair.ts.
REM
REM  WHAT A GREEN RESULT MEANS
REM    "The autotest ran to its end in a real Eden with no engine error." It does
REM    not mean the dialog RENDERS correctly: only a screenshot says that.
REM
REM  Arma must not already be running: a second instance ignores -mod and shares
REM  the RPT, and the verdict would be about the wrong process.
REM ===========================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set NO_BUILD=0
set TIMEOUT=900
set KEEP=0
set ISOLATE=0
set VERBOSE=0
set DRY=0

:parse
if "%~1"=="" goto :parsed
if /i "%~1"=="--no-build"  set NO_BUILD=1
if /i "%~1"=="--keep-open" set KEEP=1
if /i "%~1"=="--isolate"   set ISOLATE=1
if /i "%~1"=="--verbose"   set VERBOSE=1
if /i "%~1"=="--dry-run"   set DRY=1
if /i "%~1"=="--timeout" (
  set TIMEOUT=%~2
  shift
)
shift
goto :parse
:parsed

echo.
echo ============================================================================
echo   EEM  -  test in game
echo ============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo   ECHEC - node introuvable dans le PATH
  endlocal & exit /b 1
)

set ARMA_DIR=C:\Program Files (x86)\Steam\steamapps\common\Arma 3
if not "%EEM_ARMA_DIR%"=="" set ARMA_DIR=%EEM_ARMA_DIR%
set EXE=!ARMA_DIR!\arma3_x64.exe
if not exist "!EXE!" set EXE=!ARMA_DIR!\arma3.exe

if "%DRY%"=="1" goto :launch

REM ------------------------------------------------------------------- build
if "%NO_BUILD%"=="0" (
  echo [1/3] build + installation de @EEM-TEST
  call tools\build.bat --test
  if errorlevel 1 (
    echo.
    echo   ECHEC - le build a echoue, rien n'est lance ^(voir ci-dessus^)
    endlocal & exit /b 1
  )
) else (
  echo [1/3] build ignore ^(--no-build^) : on teste ce qui est deja installe
)

if not exist "!EXE!" (
  echo   ECHEC - arma3_x64.exe introuvable sous !ARMA_DIR!
  echo   Definissez EEM_ARMA_DIR, par exemple : set EEM_ARMA_DIR=D:\SteamLibrary\steamapps\common\Arma 3
  endlocal & exit /b 1
)
if not exist "!ARMA_DIR!\@EEM-TEST\addons\eem.pbo" (
  echo   ECHEC - @EEM-TEST n'est pas installe sous !ARMA_DIR!
  echo   Lancez sans --no-build pour le construire et l'installer.
  endlocal & exit /b 1
)

if not exist "!ARMA_DIR!\@EEM-TEST\EEM_x64.dll" (
  echo   ECHEC - @EEM-TEST ne contient pas EEM_x64.dll : sans l'extension, tout
  echo   callExtension echoue ^(serveur OFFLINE^). Lancez sans --no-build.
  endlocal & exit /b 1
)
if exist "!ARMA_DIR!\EEM_x64.dll" echo   ATTENTION : EEM_x64.dll perime a la racine du jeu ^(non utilise, supprimez-le a la main^)

REM ---------------------------------------------------- refuse a second Arma
tasklist /FI "IMAGENAME eq arma3_x64.exe" 2>nul | find /I "arma3_x64.exe" >nul
if not errorlevel 1 (
  echo   ECHEC - Arma 3 est deja en cours d'execution. Fermez-le : une seconde
  echo   instance ignorerait -mod=@EEM-TEST et le verdict serait celui d'un autre run.
  endlocal & exit /b 1
)

:launch
echo.
echo [2/3] lancement d'Arma 3 dans Eden, puis attente du DONE ^(timeout !TIMEOUT! s^)
set WATCH=node tools\rpt_wait.cjs --exe "!EXE!" --timeout !TIMEOUT!
if "%KEEP%"=="1" set WATCH=!WATCH! --keep-open
if "%VERBOSE%"=="1" set WATCH=!WATCH! --verbose
if "%ISOLATE%"=="1" set WATCH=!WATCH! --profiles "%TEMP%\eem-testprofile"
if "%DRY%"=="1" set WATCH=!WATCH! --dry-run

!WATCH!
set RC=!errorlevel!
if "%DRY%"=="1" (
  echo.
  echo   dry-run : rien n'a ete lance.
  endlocal & exit /b 0
)

echo.
echo [3/3] verdict
if "!RC!"=="0" (
  echo   OK  -  DONE sans echec et sans erreur moteur.
) else if "!RC!"=="1" (
  echo   ECHEC - un controle de l'autotest a echoue, ou le RPT contient des erreurs moteur.
) else if "!RC!"=="2" (
  echo   ECHEC - delai depasse : pas de ligne DONE. Eden ne s'est pas ouvert, ou @EEM-TEST n'est pas arme.
) else if "!RC!"=="3" (
  echo   ECHEC - Arma s'est ferme avant le DONE ^(plantage ou erreur de compilation^).
) else (
  echo   ECHEC - erreur d'utilisation ^(code !RC!^).
)
echo ============================================================================
echo.

if "!RC!"=="0" ( endlocal & exit /b 0 )
endlocal & exit /b 1
