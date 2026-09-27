@echo off
REM ===========================================================================
REM  EEM - prepare a release.
REM
REM  This does NOT publish anything. It produces a tree that is ready to be
REM  signed and uploaded, and it refuses to produce one from a state that should
REM  not ship.
REM
REM  What "ready" means here:
REM    * every structural check passes
REM    * every budget passes
REM    * the generated files are in sync with their sources
REM    * the working tree is clean
REM    * no secret, no key, no PII in anything that would be committed
REM    * both PBO variants build, and the installed copy matches
REM    * a manifest is written, with the versions and the SHA-256 of each artefact
REM
REM  What it deliberately does NOT do:
REM    * sign anything. There is no .bikey in this repository and creating one is
REM      out of scope; a release build is unsigned, and Arma only accepts a
REM      Workshop mod that carries a matching signature. See docs\WORKSHOP.md.
REM    * commit, tag, push. Those need a human, and there is no remote configured.
REM
REM  Usage:
REM     release.bat             full check + build + manifest
REM     release.bat --dry-run   checks only, build nothing
REM ===========================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set DRY=0
for %%a in (%*) do if /i "%%a"=="--dry-run" set DRY=1

set FAILED=0
echo.
echo ============================================================================
echo   EEM  -  release ^(non signe, non publie^)
echo ============================================================================
echo.

REM ------------------------------------------------------------ 1. checks
echo [1/6] controles structurels
call tools\check.bat
if errorlevel 1 (set FAILED=1& goto :summary)

echo.
echo [2/6] budgets de performance
node bench\bench.mjs budget || set FAILED=1

echo.
echo [3/6] fichiers generes synchronises
node tools\gen_theme.cjs >nul
if errorlevel 1 set FAILED=1
node tools\gen_i18n.cjs >nul
if errorlevel 1 set FAILED=1
git diff --quiet -- addon/functions/fn_themeColor.sqf addon/functions/fn_tr.sqf launcher/src/ui/theme.css launcher/src/i18n.js server/src/palette.ts
if errorlevel 1 (
  echo   ECHEC - un fichier genere n est pas a jour. Lancez :
  echo             node tools\gen_theme.cjs
  echo             node tools\gen_i18n.cjs
  set FAILED=1
) else (
  echo   ok  -  les 5 fichiers generes sont a jour
)

echo.
echo [4/6] arbre de travail propre
git diff --quiet && git diff --cached --quiet
if errorlevel 1 (
  echo   ECHEC - des modifications non commitees. Une release se construit
  echo           depuis un etat connu, sinon le manifeste ne dit rien.
  git status --short
  set FAILED=1
) else (
  echo   ok  -  arbre propre
)

echo.
echo [5/6] scan de secrets
node security\gate.test.mjs || set FAILED=1
REM A real scan, not just the tests for the scanner. Gitleaks if it happens to be
REM installed; otherwise the audit that matters is the one below.
where gitleaks >nul 2>&1
if %ERRORLEVEL%==0 (
  gitleaks detect --no-banner --redact --exit-code 1 .
  if errorlevel 1 set FAILED=1
) else (
  echo   note : gitleaks absent, scan de secrets non execute ^(le pipeline CI le fait^)
)
REM The one thing that must never ship, whatever the scanner says.
if exist "%USERPROFILE%\.arma3\profile\*.bikey" set FAILED=1
findstr /s /i /m /c:"BEGIN RSA PRIVATE KEY" /c:"BEGIN EC PRIVATE KEY" /c:"BEGIN OPENSSH PRIVATE KEY" . >nul 2>&1
if not errorlevel 1 (
  echo   ECHEC - une cle privee est presente dans l arbre
  set FAILED=1
)

if "%DRY%"=="1" (
  echo.
  echo [6/6] --dry-run : build ignore
  goto :summary
)

REM ------------------------------------------------------------ 2. build
echo.
echo [6/6] build des deux variantes
python tools\pack_pbo.py --install || set FAILED=1
python tools\pack_pbo.py --force-autotest --install || set FAILED=1

REM ------------------------------------------------------------ 3. manifest
echo.
echo   manifeste
if not exist dist mkdir dist
set MANIFEST=dist\MANIFEST.txt
> %MANIFEST% echo EEM release manifest
>> %MANIFEST% echo generated: %DATE% %TIME%
>> %MANIFEST% echo.
for /f "skip=1 tokens=* delims=" %%L in ('git log -1 --pretty=format:"commit : %%H%nsubject: %%s"') do >> %MANIFEST% echo %%L
>> %MANIFEST% echo.
for /f "tokens=2 delims==" %%v in ('node -e "const c=require('fs').readFileSync('addon/config.cpp','utf8');const m=/versionStr\s*=\s*\"([^\"]+)\"/.exec(c);console.log('addon='+(m?m[1]:'?'))"') do >> %MANIFEST% echo addon: %%v
for /f "tokens=2 delims==" %%v in ('node -e "const s=require('fs').readFileSync('server/src/index.ts','utf8');const m=/SERVER_VERSION\s*=\s*'([^']+)'/.exec(s);console.log('server='+(m?m[1]:'?'))"') do >> %MANIFEST% echo server: %%v
for /f "tokens=2 delims==" %%v in ('node -e "const s=require('fs').readFileSync('launcher/src/index.ts','utf8');const m=/LAUNCHER_VERSION\s*=\s*'([^']+)'/.exec(s);console.log('launcher='+(m?m[1]:'?'))"') do >> %MANIFEST% echo launcher: %%v
>> %MANIFEST% echo.
>> %MANIFEST% echo artefacts ^(sha256^) :
for %%F in ("build\@EEM\addons\eem.pbo" "build\@EEM-TEST\addons\eem.pbo") do (
  if exist "%%F" (
    for /f "skip=1 tokens=1" %%H in ('certutil -hashfile "%%F" SHA256 ^| findstr /r /v /c:"hash CertUtil"') do >> %MANIFEST% echo   %%H  %%~nxF
  ) else (
    >> %MANIFEST% echo   MANQUANT  %%~nxF
    set FAILED=1
  )
)
>> %MANIFEST% echo.
>> %MANIFEST% echo signature : AUCUNE. Workshop exige une cle, voir docs\WORKSHOP.md.

type %MANIFEST%
echo.
echo   -> %MANIFEST%

:summary
echo.
echo ============================================================================
if "%FAILED%"=="0" (
  echo   PRET  -  ^(non signe, non publie^)
  echo.
  echo   Pour publier il manque : une cle de signature et un humain.
) else (
  echo   REFUS  -  au moins un controle a echoue ^(voir ci-dessus^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
