@echo off
node "%~dp0build_all.cjs" %*
exit /b %ERRORLEVEL%
