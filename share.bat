@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required - install it from https://nodejs.org
  pause
  exit /b 1
)

rem -- If the server is already running, show its address instead of crashing --
netstat -ano | findstr ":5173" | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo Server is ALREADY RUNNING on port 5173.
  set "IP="
  for /f %%a in ('powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 -PrefixOrigin Dhcp -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress"') do set IP=%%a
  if defined IP (
    echo Phone URL: http://%IP%:5173
  ) else (
    echo Phone URL: http://THIS-PCs-WiFi-IP:5173
  )
  echo Close this window, or stop the other server first.
  pause
  exit /b 0
)

set HOST=0.0.0.0
node server.mjs

echo.
echo Server stopped or failed to start - reason shown above.
pause
