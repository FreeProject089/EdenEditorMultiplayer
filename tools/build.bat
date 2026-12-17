@echo off
REM ===========================================================================
REM  EEM - build the addon and install it next to Arma 3.
REM
REM  Run this before opening the game. It builds @EEM, installs it, and with
REM  --test builds the autotest variant @EEM-TEST.
REM
REM  WHY --install IS NOT OPTIONAL
REM  ------------------------------
REM  pack_pbo.py writes build\@EEM and stops. Arma loads its OWN copy from the
REM  game folder. Without the install step a run tests whatever was already
REM  there: a full autotest run passed against a PBO from an hour earlier, and
REM  the only symptom in the RPT was an XML error for markup deleted two commits
REM  before. The install prints the byte count it wrote, and this script then
REM  compares the two files, so a stale install is visible BEFORE a run.
REM
REM  Options:
REM     build.bat            build + install @EEM
REM     build.bat --test     also build @EEM-TEST (enables the autotest hook)
REM     build.bat --clean    remove build\ first
REM     build.bat --run      after building @EEM-TEST, launch Arma with it
REM
REM  WHY --run IS A SEPARATE FLAG
REM  ----------------------------
REM  Launching the game is slow, irreversible and grabs the mouse, so it is
REM  never implied. A "build and test" button that opens Arma every time is
REM  unusable in CI and irritating by hand. The two steps stay separate and
REM  --run is the one that pulls the trigger.
REM
REM  A batch file must not be edited with a blind find-and-replace. A stray
REM  "echo." in this file was replaced by "endlocal & exit /b %FAILED%" on every
REM  occurrence at once, which corrupted all of them. Read it, or rewrite it.
REM ===========================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set FAILED=0
set DO_TEST=0
set DO_CLEAN=0
set DO_RUN=0
for %%a in (%*) do (
  if /i "%%a"=="--test"  set DO_TEST=1
  if /i "%%a"=="--clean" set DO_CLEAN=1
  if /i "%%a"=="--run"   set DO_RUN=1
)

echo.
echo ============================================================================
echo   EEM  -  build
echo ============================================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
  echo   FATAL: python not on PATH
  endlocal & exit /b 1
)

set ARMA_DIR=C:\Program Files (x86)\Steam\steamapps\common\Arma 3
if not "%EEM_ARMA_DIR%"=="" set ARMA_DIR=%EEM_ARMA_DIR%

if not exist "!ARMA_DIR!" (
  echo   WARNING: Arma folder not found
  echo     !ARMA_DIR!
  echo   Set EEM_ARMA_DIR, for example:
  echo     set EEM_ARMA_DIR=D:\SteamLibrary\steamapps\common\Arma 3
  echo   The build goes on, but nothing will be installed.
  echo.
)

if "%DO_CLEAN%"=="1" (
  echo   --clean: removing build\
  if exist build rmdir /s /q build
)

echo [1/3] regenerating the derived files
node tools\gen_theme.cjs
if errorlevel 1 set FAILED=1
node tools\gen_i18n.cjs
if errorlevel 1 set FAILED=1

echo.
echo [2/3] build + install @EEM
python tools\pack_pbo.py --install
if errorlevel 1 set FAILED=1

echo.
echo [3/3] build + install @EEM-TEST
if "%DO_TEST%"=="1" (
  python tools\pack_pbo.py --force-autotest --install
  if errorlevel 1 set FAILED=1
) else (
  echo   skipped ^(pass --test for the autotest build^)
)

REM ------------------------------------------------------------------ verify
REM The point of --install is that both copies are the same file, so compare
REM them. A first version parsed `dir` output with findstr and reported "nothing
REM installed" on a run where the install had just printed a byte count - a
REM check that cries wolf gets ignored, which is worse than no check.
REM %%~zF is the size in bytes: no parsing, no locale, no findstr.
echo.
echo   check: does the installed file match the build?
set BUILT=0
set INSTALLED=0
if exist "build\@EEM\addons\eem.pbo" for %%F in ("build\@EEM\addons\eem.pbo") do set BUILT=%%~zF
if exist "!ARMA_DIR!\@EEM\addons\eem.pbo" for %%F in ("!ARMA_DIR!\@EEM\addons\eem.pbo") do set INSTALLED=%%~zF

if "!BUILT!"=="0" (
  echo   FAILED - build\@EEM\addons\eem.pbo not found
  set FAILED=1
) else if "!INSTALLED!"=="0" (
  echo   FAILED - nothing installed, see the packer message above
  set FAILED=1
) else if "!BUILT!"=="!INSTALLED!" (
  echo   OK  -  build and install match ^(!BUILT! bytes^)
) else (
  echo   FAILED - build=!BUILT! bytes, installed=!INSTALLED! bytes
  echo           Arma would load a different version from the one you just
  echo           built. That is exactly what --install is there to prevent.
  set FAILED=1
)

REM The extension ships INSIDE the mod (root of @EEM): compare it as well. A
REM copy in the game root is never written and, if one exists, is only reported.
set DLL_B=0
set DLL_I=0
if exist "build\@EEM\EEM_x64.dll" for %%F in ("build\@EEM\EEM_x64.dll") do set DLL_B=%%~zF
if exist "!ARMA_DIR!\@EEM\EEM_x64.dll" for %%F in ("!ARMA_DIR!\@EEM\EEM_x64.dll") do set DLL_I=%%~zF
if "!DLL_B!"=="0" (
  echo   FAILED - build\@EEM\EEM_x64.dll not found: build extension\ ^(or keep prebuilt\^), then run this again
  set FAILED=1
) else if "!DLL_I!"=="0" (
  echo   FAILED - EEM_x64.dll is not installed in @EEM
  set FAILED=1
) else if "!DLL_B!"=="!DLL_I!" (
  echo   OK  -  extension EEM_x64.dll installed in @EEM ^(!DLL_B! bytes^)
) else (
  echo   FAILED - EEM_x64.dll build=!DLL_B! bytes, installed=!DLL_I! bytes
  set FAILED=1
)
if exist "!ARMA_DIR!\EEM_x64.dll" echo   WARNING: a stale EEM_x64.dll sits in the game root and may shadow the mod's copy: delete it by hand ^(left untouched^)

REM ------------------------------------------------------------------- launch
REM Arma needs the -mod parameter to load a mod at all, and it needs the mod to
REM be a PATH it can resolve. -mod=@EEM-TEST is relative to the game folder's
REM parent on some installs, so the mod is passed the way the game's own
REM launcher does it. Getting this wrong produces a run with no addon loaded and
REM no error: the RPT has no EEM line in it.
if "!DO_RUN!"=="1" (
  echo.
  echo   starting Arma with @EEM-TEST
  if "!DO_TEST!"=="0" echo   WARNING: --run without --test, the autotest will not be armed.
  set EXE=!ARMA_DIR!\arma3_x64.exe
  if not exist "!EXE!" set EXE=!ARMA_DIR!\arma3.exe
  if not exist "!EXE!" (
    echo   FAILED - arma3_x64.exe not found under !ARMA_DIR!
    set FAILED=1
  ) else (
    REM -editor + -world=empty go straight into 3DEN (no menu, island or world
    REM composition screen to click through: commit aeec4c7). -noSplash and
    REM -skipIntro save the load screens. -noLogs is NOT passed: the RPT is where
    REM the DONE line is written. tools\test_game.bat passes the same set.
    start "" "!EXE!" -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause -noPauseAudio -window -showScriptErrors
    echo   OK  - started. The DONE line is in the RPT, not in this window.
    echo   To wait for the verdict and get an exit code: tools\test_game.bat
  )
)

echo.
echo ============================================================================
if "%FAILED%"=="0" (
  echo   To test in the game: tools\build.bat --test --run
  echo   In the RPT, look for   DONE pass=^<n^> fail=^<n^> skip=^<n^>
  echo   A DONE line with no "Error" is the only "it works" that counts.
) else (
  echo   REFUSED - a step failed ^(see above^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
