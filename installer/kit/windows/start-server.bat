@echo off
rem Host a session on your network (TCP 8090). Prints the address to share. The admin token is made
rem on first start and kept in %LOCALAPPDATA%\EEM\admin.token (only 4 characters are printed).
rem Never give the admin token to testers. Open TCP 8090 in the Windows firewall for LAN players.
cd /d "%~dp0"
if exist "%~dp0eem-server.exe" goto here
"%LOCALAPPDATA%\Programs\EEM\eem-server.exe" --host %*
goto end
:here
"%~dp0eem-server.exe" --host %*
:end
pause
