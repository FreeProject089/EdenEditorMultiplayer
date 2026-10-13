@echo off
REM EEM command line. The same commands as the in-game panel and the launcher console.
REM   eem status      eem branch switch roads --yes      eem help
REM   eem             (no words: an interactive prompt with history and Tab)
node "%~dp0tools\eem.cjs" %*
exit /b %ERRORLEVEL%
