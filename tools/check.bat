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

for /f "tokens=*" %%v in ('node --version') do set NODEV=%%v
echo   node    !NODEV!

REM ---------------------------------------------------------------- protocol
echo.
echo [1/11] protocol tests ^(fast tier, Rust server; tests\run.ts builds server-rs when it is missing^)
node tests\run.ts || set FAILED=1
if "%DO_SLOW%"=="1" (
  echo.
  echo [1b/11] slow tier ^(stress, scenarios at full size^)
  node tests\run.ts --slow || set FAILED=1
)

REM ---------------------------------------------------------------- types
echo.
echo [2/11] typescript ^(the test suite; its dev dependencies: cd tests ^&^& npm ci^)
pushd tests
call node_modules\.bin\tsc --noEmit -p tsconfig.json
if errorlevel 1 set FAILED=1
popd

REM ---------------------------------------------------------------- linters
echo.
echo [3/11] module shape ^(CJS + import type^)
node tools\module_shape.cjs || set FAILED=1
where cargo >nul 2>&1 && (cargo check -q --manifest-path eem-common\Cargo.toml || set FAILED=1) || echo   SKIP: cargo not on PATH, eem-common ^(server-rs json.rs + crypto.rs built alone^) not checked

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
echo [7/11] theme, translations, generated files
node tools\theme.test.mjs || set FAILED=1
node tools\i18n.test.mjs || set FAILED=1
REM The BetterInstaller rebuild environment (low-memory cargo env, toolchain pick, OOM hint).
node tools\bi_env.test.cjs || set FAILED=1
REM What installers and packagers must never do (ship filter, registry read, NSIS uninstall list).
node tools\installer_safety.test.cjs || set FAILED=1
REM The docs checker and the release-notes rules, each proved on a broken case.
node tools\docs_check.test.cjs || set FAILED=1
node tools\release_notes.test.cjs || set FAILED=1
REM tools\ itself: every tool in tools\dev.cjs or NOT_A_COMMAND, tools\README*.md up to date.
node tools\dev.test.cjs || set FAILED=1
REM The translation tables (fn_tr.sqf, fn_langList.sqf, the app's and the console's).
node tools\gen_i18n.cjs --check || set FAILED=1
REM The user guides the app embeds (app-native\src\gen\docs.rs), against the nav of mkdocs.yml.
node tools\gen_app_docs.cjs --check || set FAILED=1
REM Official mod compatibility sheets (compat\sheets) and the block they generate in config.cpp.
node tools\compat_lint.cjs || set FAILED=1
node tools\gen_compat.cjs --check || set FAILED=1
REM The code gate cases shared with the server (tests\fixtures\code_keys.json), as the autotest reads them.
node tools\gen_codekeys.cjs --check || set FAILED=1
REM Dock geometry (overlap, overflow, EN+FR text fit) of the Eden panel.
node tools\dock_geometry.cjs || set FAILED=1
REM Brand copies (the site mark and social image) must equal assets\.
node tools\sync_assets.cjs --check || set FAILED=1
REM The one extension DLL in git (prebuilt\) must not be older than extension\'s source.
node tools\prebuilt_dll.cjs || set FAILED=1
node tools\prebuilt_dll.cjs --selftest || set FAILED=1
REM The docs site renders Markdown with this. It escapes its input before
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
REM Every copy gen_version writes (Cargo.toml and lock, generated constants) must match version.json.
node tools\gen_version.cjs --check || set FAILED=1

REM ---------------------------------------------------------------- security
echo.
echo [9/11] security
node security\gate.test.mjs || set FAILED=1
node security\semgrep-sqf.test.mjs || set FAILED=1
REM AGENTS.md rule 3: server-rs and eem-common lock only themselves, the app only its allowed crates.
node security\deps.test.mjs || set FAILED=1
node security\deps.mjs --out "%TEMP%\eem-deps-policy.json" || set FAILED=1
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
  echo   FAILED - at least one check failed ^(see above^)
)
echo ============================================================================
echo.

endlocal & exit /b %FAILED%
