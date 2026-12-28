@echo off
setlocal
cd /d "%~dp0"
if "%PORT%"=="" set PORT=4747
start "BotDesk Server" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:%PORT%"
