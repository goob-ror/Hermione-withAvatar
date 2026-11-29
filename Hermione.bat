@echo off
rem Hermione launcher: starts Hermione (npm run dev) and opens it in your browser.
rem Close this window to stop Hermione.
title Hermione
cd /d "%~dp0"

set "URL=http://localhost:3000"

rem Already running? Just open the browser.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 '%URL%/api/health' | Out-Null; exit 0 } catch { if ($_.Exception.Response) { exit 0 } else { exit 1 } }"
if %errorlevel%==0 (
  start "" "%URL%"
  exit /b 0
)

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or not on PATH. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo First run: installing packages...
  call npm install || (pause & exit /b 1)
)

rem Open the browser once the server answers (in the background).
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 180; $i++) { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%' | Out-Null; Start-Process '%URL%'; exit } catch { if ($_.Exception.Response) { Start-Process '%URL%'; exit } }; Start-Sleep 1 }"

echo Starting Hermione at %URL% ...
echo Keep this window open while you use her. Close it to stop Hermione.
echo.
call npm run dev
echo.
echo Hermione stopped.
pause
