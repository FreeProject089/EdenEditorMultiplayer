@echo off
setlocal
rem One command: build every installer and executable, the Workshop folders, a changelog, then assemble
rem ONE documented release folder and ONE zip (Windows + Linux + Docker) in dist\, and verify it.
rem
rem   tools\build_release.bat [--version x.y.z] [--fast] [--open] [--out DIR] [--skip-...] [--no-...]
rem   Every option is listed, with its effect, at the top of tools\build_release.cjs and in tools\README.md.
rem   --fast  keeps what is already in dist\ and build\ and only assembles + verifies
rem Output: dist\release\EEM-<version>\   dist\EEM-<version>-all.zip (+ .sha256)   build\@EEM-workshop (upload this)
rem Nothing is signed, committed, tagged or published. Details: tools\build_release.cjs
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo RELEASE FAILED: Node.js is not installed or not on PATH.
  echo   Install Node.js 22.18 or newer:  winget install OpenJS.NodeJS.LTS   ^(or https://nodejs.org^)
  exit /b 1
)
set "FORCE_COLOR=1"
node tools\build_release.cjs %*
exit /b %errorlevel%
