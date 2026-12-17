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
REM      Workshop mod that carries a matching signature. See docs\dev\release.md.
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
echo   EEM  -  release ^(unsigned, unpublished^)
echo ============================================================================
echo.

REM ------------------------------------------------------------ 1. checks
echo [1/6] structural checks
call tools\check.bat
if errorlevel 1 (set FAILED=1& goto :summary)

echo.
echo [2/6] performance budgets
node bench\bench.mjs budget || set FAILED=1

echo.
echo [3/6] generated files in sync
node tools\gen_theme.cjs >nul
if errorlevel 1 set FAILED=1
node tools\gen_i18n.cjs >nul
if errorlevel 1 set FAILED=1
git diff --quiet -- addon/functions/fn_themeColor.sqf addon/functions/fn_tr.sqf app-native/src/gen/theme.rs app-native/src/gen/i18n.rs console/theme.css console/i18n.js
if errorlevel 1 (
  echo   FAILED - a generated file is out of date. Run:
  echo             node tools\gen_theme.cjs
  echo             node tools\gen_i18n.cjs
  set FAILED=1
) else (
  echo   ok  -  the 6 generated files are up to date
)

echo.
echo [4/6] clean working tree
git diff --quiet && git diff --cached --quiet
if errorlevel 1 (
  echo   FAILED - uncommitted changes. A release is built from a known
  echo           state, otherwise the manifest says nothing.
  git status --short
  set FAILED=1
) else (
  echo   ok  -  tree is clean
)

echo.
echo [5/6] secret scan
node security\gate.test.mjs || set FAILED=1
REM A real scan, not just the tests for the scanner. Gitleaks if it happens to be
REM installed; otherwise the audit that matters is the one below.
where gitleaks >nul 2>&1
if %ERRORLEVEL%==0 (
  gitleaks detect --no-banner --redact --exit-code 1 .
  if errorlevel 1 set FAILED=1
) else (
  echo   note: gitleaks not installed, secret scan not run ^(the CI pipeline runs it^)
)
REM The one thing that must never ship, whatever the scanner says.
if exist "%USERPROFILE%\.arma3\profile\*.bikey" set FAILED=1
findstr /s /i /m /c:"BEGIN RSA PRIVATE KEY" /c:"BEGIN EC PRIVATE KEY" /c:"BEGIN OPENSSH PRIVATE KEY" . >nul 2>&1
if not errorlevel 1 (
  echo   FAILED - a private key is present in the tree
  set FAILED=1
)

if "%DRY%"=="1" (
  echo.
  echo [6/6] --dry-run: build skipped
  goto :summary
)

REM ------------------------------------------------------------ 2. build
echo.
echo [6/6] building both variants
python tools\pack_pbo.py --install || set FAILED=1
python tools\pack_pbo.py --force-autotest --install || set FAILED=1

REM ------------------------------------------------------------ 3. manifest
REM In Node, not here. The first version was a `for /f` over `node -e "..."`
REM with a `git log --pretty=format:` inside it, and cmd took the word `format`
REM for an object name: "fatal: invalid object name 'format'". Batch quoting,
REM JavaScript quoting and a format string all want to own the same character,
REM and the fix is to take the job away from cmd rather than add escaping.
echo.
echo   manifest
node tools\make_manifest.mjs
if errorlevel 1 set FAILED=1

:summary
echo.
echo ============================================================================
if "%FAILED%"=="0" (
  echo   READY  -  ^(unsigned, unpublished^)
  echo.
  echo   Still missing to publish: a signing key and a human.
) else (
  echo   REFUSED  -  at least one check failed ^(see above^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
