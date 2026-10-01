@echo off
REM ===========================================================================
REM  EEM - live test with the REAL game.
REM
REM    tools\test_live.bat               start the EEM server (scratch data), a scripted
REM                                      second client "FakePeer", and Arma 3 with @EEM
REM                                      (production mod) straight into Eden (-editor)
REM    tools\test_live.bat --dry-run     launch nothing of Arma: same server + peer processes
REM                                      against a SimEden standing in for the game
REM    tools\test_live.bat --port 8095   another server port (default 8090; 8181 is refused)
REM    tools\test_live.bat --session ID  join that session instead of waiting for a public lobby
REM    tools\test_live.bat --no-arma     server + peer only, start Arma yourself
REM    tools\test_live.bat --duration 120 stop after 120 s
REM
REM  It does NOT build: run tools\build.bat first (this uses @EEM, not @EEM-TEST,
REM  and refuses to run if @EEM is not installed). Set EEM_ARMA_DIR if Arma is not
REM  in the default Steam folder.
REM
REM  WHAT YOU CHECK (no script can see it): in Eden, Tools > EEM, host a lobby: a
REM  peer named FakePeer, its camera, its selection halo, a crate that appears and
REM  moves, and a coloured ghost gliding during its 3 s drag (K7 live stream).
REM  Then drag something yourself: the peer log prints "<- live Eden drag".
REM  French instructions are printed when it starts.
REM
REM  EXIT CODE  0 = clean / dry run verified, 1 = a check failed, 4 = environment.
REM ===========================================================================
setlocal
cd /d "%~dp0.."
where node >nul 2>&1
if errorlevel 1 (
  echo   ECHEC - node introuvable dans le PATH
  endlocal & exit /b 4
)
node tools\test_live.cjs %*
set RC=%errorlevel%
endlocal & exit /b %RC%
