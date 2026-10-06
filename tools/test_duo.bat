@echo off
REM ===========================================================================
REM  EEM - TWO real Arma instances on one PC: A hosts, B joins, a scripted
REM  scenario runs in both, a verdict is printed from both RPTs + the server log.
REM
REM    tools\test_duo.bat               server (scratch data) + 2 x arma3_x64.exe with @EEM,
REM                                     profiles EEMDUO_A / EEMDUO_B, -world=VR -editor -window
REM    tools\test_duo.bat --dry-run     launch nothing of Arma: two SimEden stand-ins play A and B
REM    tools\test_duo.bat --manual      server + intents only, you start both Arma (commands printed)
REM    tools\test_duo.bat --timeout 300 --port 8095 --keep-open --keep-logs --no-pos
REM
REM  Does NOT build: run tools\build.bat first (uses @EEM, not @EEM-TEST). Set EEM_ARMA_DIR
REM  if Arma is not in the default Steam folder. The launch-intent + [EEM-DUO] scenario
REM  contract is at the top of tools\test_duo.cjs and in docs\TESTING.md.
REM
REM  EXIT CODE  0 = verdict OK, 1 = a check failed, 4 = environment.
REM ===========================================================================
setlocal
cd /d "%~dp0.."
where node >nul 2>&1
if errorlevel 1 (
  echo   ECHEC - node introuvable dans le PATH
  endlocal & exit /b 4
)
node tools\test_duo.cjs %*
set RC=%errorlevel%
endlocal & exit /b %RC%
