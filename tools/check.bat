@echo off
REM ===========================================================================
REM  EEM - quick check. No build, no install, no game.
REM
REM  This is the one to run before you commit. Nine linters and five test
REM  suites, a few seconds, and it catches the class of defect that costs the
REM  most: something that is valid, loads, and does nothing.
REM
REM  It does NOT tell you the addon works. It cannot. Only bench\... and a real
REM  Arma run do that, and a green result here has never meant "works in game" -
REM  it has meant "the structural checks pass" four times out of five.
REM ===========================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set FAILED=0

echo.
echo ============================================================================
echo   EEM  -  check
echo ============================================================================
echo.

where node >nul 2>&1 || (echo   FATAL: node not on PATH ^(need 22.18+^) & set FAILED=1 & goto :eof)
where python >nul 2>&1 || (echo   FATAL: python not on PATH & set FAILED=1 & goto :eof)

for /f "tokens=*" %%v in ('node --version') do set NODEV=%%v
echo   node    !NODEV!

REM ---------------------------------------------------------------- protocol
echo.
echo [1/9] protocol tests
node tests\run.ts || set FAILED=1

REM ---------------------------------------------------------------- types
echo.
echo [2/9] typescript
pushd server
call node_modules\.bin\tsc --noEmit -p tsconfig.json
if errorlevel 1 set FAILED=1
popd

REM ---------------------------------------------------------------- linters
echo.
echo [3/9] module shape ^(CJS + import type^)
node tools\module_shape.cjs || set FAILED=1

echo.
echo [4/9] sqf structure
node tools\sqf_lint.cjs || set FAILED=1

echo.
echo [5/9] config structure
node tools\config_lint.cjs || set FAILED=1

echo.
echo [6/9] dialog wiring
node tools\check_protocol_kinds.cjs
node tools\check_dialog.cjs || set FAILED=1
REM Two controls sharing one idc is invisible in a screenshot and ambiguous in
REM the engine: displayCtrl returns one of them and the other is unreachable.
REM The repo had this - EEM_Accent and EEM_AboutT100 both claimed idc 100.
node tools\check_idc.cjs || set FAILED=1

echo.
echo [7/9] theme and translations
node tools\theme.test.mjs || set FAILED=1
node tools\i18n.test.mjs || set FAILED=1
REM The docs panel renders Markdown with this. It escapes its input before
REM generating any tag, and that is a security property, so it is checked here
REM rather than left to be noticed in a browser.
node --test tools\markdown.test.mjs || set FAILED=1

REM ---------------------------------------------------------------- versions
REM The four generated version constants are compared with version.json, and
REM the self-test breaks the config on purpose to prove the comparison can
REM fail. A version checker that cannot fail reports "fine" for ever.
echo.
echo [8/9] versions
node --test tools\version.test.mjs || set FAILED=1
node tools\version.selftest.cjs || set FAILED=1

REM ---------------------------------------------------------------- security
echo.
echo [9/9] security
node security\gate.test.mjs || set FAILED=1
node security\semgrep-sqf.test.mjs || set FAILED=1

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
