@echo off
setlocal
cd /d "%~dp0"

REM 启动原生桌面程序；其内置 node 后端会自动拉起
if exist "%~dp0PS5HubDesktop.exe" (
  start "" "%~dp0PS5HubDesktop.exe"
  exit /b 0
)

REM 兼容旧包：未包含桌面程序时退回浏览器方式
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js (https://nodejs.org/)
  echo.
  pause
  exit /b 1
)
start "" /b node --use-system-ca "local\scripts\server.js"
set /a tries=0
:wait
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8123/api/ping' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>nul
if %errorlevel% equ 0 (
  start "" "http://127.0.0.1:8123/?today=1"
  exit /b 0
)
set /a tries+=1
if %tries% geq 30 (
  echo 启动超时，请检查日志。
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto wait
