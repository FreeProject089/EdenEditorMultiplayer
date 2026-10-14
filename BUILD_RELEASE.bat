@echo off
setlocal
rem One command: build every installer and executable, then assemble ONE documented release folder
rem and ONE zip (Windows + Linux + Docker) in dist\.
rem   BUILD_RELEASE.bat [--no-pack] [--skip nsis,msi,linux,win,zip] [--fast]
rem   --fast  keeps what is already in dist\ and only assembles + verifies (build_all is skipped)
rem Output: dist\release\EEM-<version>\   dist\EEM-<version>-all.zip   dist\EEM-<version>-all.zip.sha256
cd /d "%~dp0"
if /i "%~1"=="--fast" goto assemble
echo [BUILD_RELEASE] 1/3 build_all
node tools\build_all.cjs %*
if errorlevel 1 echo [BUILD_RELEASE] build_all reported missing artifacts; see above. & exit /b 1
:assemble
echo [BUILD_RELEASE] 2/3 assemble folder and zip
node tools\release_all.cjs
if errorlevel 1 exit /b 1
echo [BUILD_RELEASE] 3/3 verify
node tools\verify_release.cjs --install --wsl
if errorlevel 1 exit /b 1
echo [BUILD_RELEASE] done.
exit /b 0
