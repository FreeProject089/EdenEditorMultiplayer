@echo off
REM EEM command line, from a source checkout. The same words as the in-game panel.
REM   eem status      eem branch merge roads --dry-run      eem help
REM It runs the Rust eem.exe (server-rs/src/bin/eem.rs); a release ships it as cli\eem.exe.
set EEM_EXE=%~dp0..\server-rs\target\release\eem.exe
if not exist "%EEM_EXE%" (
  echo [EEM] no eem.exe at %EEM_EXE%
  echo [EEM] build it: cd server-rs ^&^& cargo build --release --bin eem
  exit /b 2
)
"%EEM_EXE%" %*
exit /b %ERRORLEVEL%
