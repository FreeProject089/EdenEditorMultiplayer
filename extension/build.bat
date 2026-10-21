@echo off
rem Build build\dll\EEM_x64.dll with MSVC (x64). Usage: extension\build.bat
setlocal
set "VC=C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VC%" set "VC=C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VC%" echo Visual Studio C++ build tools not found. Install "Desktop development with C++" (winget install Microsoft.VisualStudio.2022.BuildTools). & exit /b 1
call "%VC%" >nul 2>&1
cd /d "%~dp0"
if not exist "..\build\dll" mkdir "..\build\dll"
cl /nologo /LD /EHsc /O2 /std:c++17 eem_extension.cpp ws2_32.lib winhttp.lib /Fe..\build\dll\EEM_x64.dll /Fo"%TEMP%\\"
set RC=%errorlevel%
del /q ..\build\dll\EEM_x64.exp ..\build\dll\EEM_x64.lib 2>nul
exit /b %RC%
