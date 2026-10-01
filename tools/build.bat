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
  echo   ATTENTION : dossier Arma introuvable
  echo     !ARMA_DIR!
  echo   Definissez EEM_ARMA_DIR, par exemple :
  echo     set EEM_ARMA_DIR=D:\SteamLibrary\steamapps\common\Arma 3
  echo   Le build continuera, mais rien ne sera installe.
  echo.
)

if "%DO_CLEAN%"=="1" (
  echo   --clean : suppression de build\
  if exist build rmdir /s /q build
)

echo [1/3] regeneration des fichiers derives
node tools\gen_theme.cjs
if errorlevel 1 set FAILED=1
node tools\gen_i18n.cjs
if errorlevel 1 set FAILED=1
REM The in-Eden panel (addon\ui\panel.html) is generated from addon\ui-src; a
REM stale one would be packed into the PBO without any message.
node tools\gen_panel.cjs
if errorlevel 1 set FAILED=1

echo.
echo [2/3] build + install de @EEM
python tools\pack_pbo.py --install
if errorlevel 1 set FAILED=1

echo.
echo [3/3] build + install de @EEM-TEST
if "%DO_TEST%"=="1" (
  python tools\pack_pbo.py --force-autotest --install
  if errorlevel 1 set FAILED=1
) else (
  echo   ignore ^(passez --test pour l'autotest^)
)

REM ------------------------------------------------------------------ verify
REM The point of --install is that both copies are the same file, so compare
REM them. A first version parsed `dir` output with findstr and reported "nothing
REM installed" on a run where the install had just printed a byte count - a
REM check that cries wolf gets ignored, which is worse than no check.
REM %%~zF is the size in bytes: no parsing, no locale, no findstr.
echo.
echo   verification : le fichier installe correspond-il au build ?
set BUILT=0
set INSTALLED=0
if exist "build\@EEM\addons\eem.pbo" for %%F in ("build\@EEM\addons\eem.pbo") do set BUILT=%%~zF
if exist "!ARMA_DIR!\@EEM\addons\eem.pbo" for %%F in ("!ARMA_DIR!\@EEM\addons\eem.pbo") do set INSTALLED=%%~zF

if "!BUILT!"=="0" (
  echo   ECHEC - build\@EEM\addons\eem.pbo introuvable
  set FAILED=1
) else if "!INSTALLED!"=="0" (
  echo   ECHEC - rien d installe, voir le message du packer
  set FAILED=1
) else if "!BUILT!"=="!INSTALLED!" (
  echo   OK  -  build et installation concordent ^(!BUILT! octets^)
) else (
  echo   ECHEC - build=!BUILT! octets, installe=!INSTALLED! octets
  echo           Arma chargerait une version differente de celle que vous venez
  echo           de compiler. C'est exactement ce que --install evite.
  set FAILED=1
)

REM The extension ships INSIDE the mod (root of @EEM): compare it as well. A
REM copy in the game root is never written and, if one exists, is only reported.
set DLL_B=0
set DLL_I=0
if exist "build\@EEM\EEM_x64.dll" for %%F in ("build\@EEM\EEM_x64.dll") do set DLL_B=%%~zF
if exist "!ARMA_DIR!\@EEM\EEM_x64.dll" for %%F in ("!ARMA_DIR!\@EEM\EEM_x64.dll") do set DLL_I=%%~zF
if "!DLL_B!"=="0" (
  echo   ECHEC - build\@EEM\EEM_x64.dll introuvable : compilez extension\ puis relancez
  set FAILED=1
) else if "!DLL_I!"=="0" (
  echo   ECHEC - EEM_x64.dll n'est pas installe dans @EEM
  set FAILED=1
) else if "!DLL_B!"=="!DLL_I!" (
  echo   OK  -  extension EEM_x64.dll installee dans @EEM ^(!DLL_B! octets^)
) else (
  echo   ECHEC - EEM_x64.dll build=!DLL_B! octets, installe=!DLL_I! octets
  set FAILED=1
)
if exist "!ARMA_DIR!\EEM_x64.dll" echo   ATTENTION : EEM_x64.dll perime a la racine du jeu : il peut masquer celui du mod, supprimez-le a la main ^(non touche^)

REM ------------------------------------------------------------------- launch
REM Arma needs the -mod parameter to load a mod at all, and it needs the mod to
REM be a PATH it can resolve. -mod=@EEM-TEST is relative to the game folder's
REM parent on some installs, so the mod is passed the way the game's own
REM launcher does it. Getting this wrong produces a run with no addon loaded and
REM no error: the RPT simply has no EEM line in it.
if "!DO_RUN!"=="1" (
  echo.
  echo   lancement d Arma avec @EEM-TEST
  if "!DO_TEST!"=="0" echo   ATTENTION : --run sans --test, l autotest ne sera pas arme.
  set EXE=!ARMA_DIR!\arma3_x64.exe
  if not exist "!EXE!" set EXE=!ARMA_DIR!\arma3.exe
  if not exist "!EXE!" (
    echo   ECHEC - arma3_x64.exe introuvable sous !ARMA_DIR!
    set FAILED=1
  ) else (
    REM -editor + -world=empty go straight into 3DEN (no menu, island or world
    REM composition screen to click through: commit aeec4c7). -noSplash and
    REM -skipIntro save the load screens. -noLogs is NOT passed: the RPT is where
    REM the DONE line is written. This is the same flag set the launcher's Play
    REM button uses (launcher DEFAULT_PLAY_FLAGS).
    start "" "!EXE!" -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause -noPauseAudio -window -showScriptErrors
    echo   OK  - lance. Le DONE se lit dans le RPT, pas dans cette fenetre.
    echo   Pour attendre le verdict et obtenir un code de sortie : tools\test_game.bat
  )
)

echo.
echo ============================================================================
if "%FAILED%"=="0" (
  echo   Pour tester dans le jeu : tools\build.bat --test --run
  echo   Dans le RPT, cherchez   DONE pass=^<n^> fail=^<n^> skip=^<n^>
  echo   Une ligne DONE sans "Error" : c'est le seul "ca marche" valable.
) else (
  echo   REFUS - une etape a echoue ^(voir ci-dessus^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
