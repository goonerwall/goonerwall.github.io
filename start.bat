@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required - install it from https://nodejs.org
  pause
  exit /b 1
)

start "" /b cmd /c "ping 127.0.0.1 -n 3 >nul & start "" http://127.0.0.1:5173"
node server.mjs
