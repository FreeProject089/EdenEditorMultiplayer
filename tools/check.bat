@echo off
REM ===========================================================================
REM  EEM - quick check. No build, no install, no game.
REM
REM  This is the one to run before you commit. Eleven stages: the FAST protocol
REM  tier (about 40 s), the typecheck, the structural linters, the security gate
REM  tests, the budgets. It catches the class of defect that costs the most:
REM  something that is valid, loads, and does nothing.
REM
REM    check.bat            fast tier (default)
REM    check.bat --slow     also the slow tier: stress + the four scenarios at
REM                         full size (about 15 s more)
REM    check.bat --pentest  also the active protocol pentest (security\pentest.mjs)
REM
REM  It does NOT tell you the addon works. It cannot. Only bench\... and a real
REM  Arma run do that, and a green result here has never meant "works in game" -
REM  it has meant "the structural checks pass" four times out of five.
REM ===========================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set FAILED=0
set DO_SLOW=0
set DO_PENTEST=0
for %%a in (%*) do (
  if /i "%%a"=="--slow"    set DO_SLOW=1
  if /i "%%a"=="--pentest" set DO_PENTEST=1
)

echo.
echo ============================================================================
echo   EEM  -  check
echo ============================================================================
echo.

where node >nul 2>&1 || (echo   FATAL: node not on PATH ^(need 22.18+^) & set FAILED=1 & goto :eof)
REM python is NOT required here: no check below runs it (pack_pbo.py is build.bat's).

for /f "tokens=*" %%v in ('node --version') do set NODEV=%%v
echo   node    !NODEV!

REM ---------------------------------------------------------------- protocol
echo.
echo [1/11] protocol tests ^(fast tier^)
node tests\run.ts || set FAILED=1
if "%DO_SLOW%"=="1" (
  echo.
  echo [1b/11] slow tier ^(stress, scenarios at full size^)
  node tests\run.ts --slow || set FAILED=1
)

REM ---------------------------------------------------------------- types
echo.
echo [2/11] typescript
pushd server
call node_modules\.bin\tsc --noEmit -p tsconfig.json
if errorlevel 1 set FAILED=1
popd

REM ---------------------------------------------------------------- linters
echo.
echo [3/11] module shape ^(CJS + import type^)
node tools\module_shape.cjs || set FAILED=1

echo.
echo [4/11] sqf structure
node tools\sqf_lint.cjs || set FAILED=1

echo.
echo [5/11] config structure
node tools\config_lint.cjs || set FAILED=1

echo.
echo [6/11] dialog wiring
node tools\check_protocol_kinds.cjs || set FAILED=1
node tools\check_dialog.cjs || set FAILED=1
REM A checker that has never been seen to fail cannot be believed: this mutates
REM the sources in memory and asserts every mutation is caught.
node tools\check_dialog.cjs --selftest || set FAILED=1
REM Two controls sharing one idc is invisible in a screenshot and ambiguous in
REM the engine: displayCtrl returns one of them and the other is unreachable.
REM The repo had this - EEM_Accent and EEM_AboutT100 both claimed idc 100.
node tools\check_idc.cjs || set FAILED=1

echo.
echo [7/11] theme, translations, generated files, panel
node tools\theme.test.mjs || set FAILED=1
node tools\i18n.test.mjs || set FAILED=1
REM The BetterInstaller rebuild environment (low-memory cargo env, toolchain pick, OOM hint).
node tools\bi_env.test.cjs || set FAILED=1
REM addon\ui\panel.html is GENERATED from addon\ui-src. --check writes nothing
REM and fails when the committed file is stale (it would otherwise be packed
REM into the PBO unnoticed). The bridge test runs the panel's JS-to-SQF contract.
node tools\gen_panel.cjs --check || set FAILED=1
node tools\panel_bridge.test.mjs || set FAILED=1
node tools\cmdref.test.mjs || set FAILED=1
REM Dialog geometry (overlap, overflow, EN+FR text fit). Python is optional for
REM check.bat, so it is skipped with a notice when there is no working python
REM (the Windows Store stub answers `python` but runs nothing).
python --version >nul 2>&1
if errorlevel 1 (
  echo   SKIP config_geometry.py: no working python on PATH ^(build.bat needs it anyway^)
) else (
  python tools\config_geometry.py || set FAILED=1
)
REM The docs panel renders Markdown with this. It escapes its input before
REM generating any tag, and that is a security property, so it is checked here
REM rather than left to be noticed in a browser.
node --test tools\markdown.test.mjs || set FAILED=1

REM ---------------------------------------------------------------- versions
REM The four generated version constants are compared with version.json, and
REM the self-test breaks the config on purpose to prove the comparison can
REM fail. A version checker that cannot fail reports "fine" for ever.
echo.
echo [8/11] versions
node --test tools\version.test.mjs || set FAILED=1
node tools\version.selftest.cjs || set FAILED=1

REM ---------------------------------------------------------------- security
echo.
echo [9/11] security
node security\gate.test.mjs || set FAILED=1
node security\semgrep-sqf.test.mjs || set FAILED=1
REM The in-game test runner's RPT watcher: it must be able to say FAIL, not only OK.
node tools\rpt_wait.test.mjs || set FAILED=1

REM ---------------------------------------------------------------- pentest
if "%DO_PENTEST%"=="1" (
  echo.
  echo [pentest] active protocol abuse test against a local server
  node security\pentest.mjs || set FAILED=1
)

REM ---------------------------------------------------------------- budgets
echo.
echo [10/11] static budgets and encoding
node bench\bench.mjs budget || set FAILED=1

REM ---------------------------------------------------------------- encoding
REM A stray non-ASCII character in a config or SQF file is a silent corruption:
REM the file parses, the label is unreadable, nothing else changes.
node tools\check_encoding.cjs || set FAILED=1

REM ---------------------------------------------------------------- result
echo.
echo ============================================================================
if "%FAILED%"=="0" (
  echo   OK  -  every structural check passed
  echo.
  echo   This is NOT a statement about the game. To know that, run:
  echo     tools\build.bat
  echo     then open Eden. One DONE line in the RPT, no error.
) else (
  echo   ECHEC - au moins un controle a echoue ^(voir ci-dessus^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
