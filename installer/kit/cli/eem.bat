@echo off
rem EEM command line (needs Node.js >= 22.18). See docs\COMMANDS.md.
node "%~dp0tools\eem.cjs" %*
exit /b %ERRORLEVEL%
