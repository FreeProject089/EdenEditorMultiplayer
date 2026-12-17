@echo off
rem Build build\dll\EEM_x64.dll with MSVC (x64). Usage: extension\build.bat
rem Every Visual Studio on the PC is tried, newest first, and the first whose vcvars64 really puts
rem an x64 cl.exe on PATH builds. A VS 18 Community was seen installed without the x64 compiler:
rem its vcvars64 "succeeds", no cl follows, and the old script died there while VS 2022 sat next to it.
setlocal
set "SRC=%~dp0"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if exist "%VSWHERE%" (
  for /f "usebackq delims=" %%P in (`"%VSWHERE%" -all -products * -sort -property installationPath`) do (
    call :try "%%P"
    if not errorlevel 2 goto :end
  )
)
rem No vswhere (Build Tools only, or a trimmed installer): the usual folders.
for %%V in (18 2022) do for %%E in (Community Professional Enterprise BuildTools) do (
  call :try "%ProgramFiles%\Microsoft Visual Studio\%%V\%%E"
  if not errorlevel 2 goto :end
)
echo No Visual Studio with an x64 C++ compiler found. Install "Desktop development with C++" (winget install Microsoft.VisualStudio.2022.BuildTools).
exit /b 1
:end
exit /b %errorlevel%

rem :try <installation folder>  ->  0 built, 1 compile error, 2 no usable x64 compiler there
:try
setlocal
set "VC=%~1\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VC%" (endlocal & exit /b 2)
call "%VC%" >nul 2>&1
where cl >nul 2>&1 || (echo   %~1: vcvars64 gives no cl.exe, trying the next one & endlocal & exit /b 2)
rem The banner of cl is translated ("for x64", "pour x64"): ask vcvars what it targets instead.
if /i not "%VSCMD_ARG_TGT_ARCH%"=="x64" (echo   %~1: vcvars64 does not target x64, trying the next one & endlocal & exit /b 2)
echo   building with %~1
cd /d "%SRC%"
if not exist "..\build\dll" mkdir "..\build\dll"
cl /nologo /LD /EHsc /O2 /std:c++17 eem_extension.cpp ws2_32.lib winhttp.lib /Fe..\build\dll\EEM_x64.dll /Fo"%TEMP%\\"
set RC=%errorlevel%
del /q ..\build\dll\EEM_x64.exp ..\build\dll\EEM_x64.lib 2>nul
if not "%RC%"=="0" set RC=1
endlocal & exit /b %RC%
