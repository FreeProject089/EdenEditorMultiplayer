@echo off
REM Start the EEM server in Docker. Creates deploy\.env with a random admin token if missing
REM (never overwritten, never committed), then runs compose.
setlocal
cd /d "%~dp0.."
node tools\docker_env.cjs
if errorlevel 1 exit /b 1
docker compose -f deploy/docker-compose.yml up -d --build
if errorlevel 1 exit /b 1
echo [EEM] started. Check: curl http://127.0.0.1:8090/v1/health
endlocal
