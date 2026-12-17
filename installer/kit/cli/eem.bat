@echo off
rem EEM command line (eem.exe, next to this file; nothing to install). See docs\COMMANDS.md.
"%~dp0eem.exe" %*
exit /b %ERRORLEVEL%
