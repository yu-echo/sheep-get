@echo off
chcp 65001 >nul
title sheep-get grab and solve
setlocal
set ROOT=%~dp0
set SS=C:\Users\Echo\Desktop\WorkBuddy\sheepscope
set CDP_URL=ws://127.0.0.1:16200

set NODE=node
if exist "C:\nvm4w\nodejs\node.exe" set NODE=C:\nvm4w\nodejs\node.exe

echo.
echo ==== [1/3] grab board via CDP ====
echo.
%NODE% "%ROOT%cdp-grab.mjs" --save
if errorlevel 1 (
  echo.
  echo [STOP] grab failed. checklist:
  echo   1. start-debugger.bat is running
  echo   2. the game was opened AFTER the debugger
  echo   3. you are inside a level, not the lobby
  echo.
  pause
  exit /b 1
)

echo.
echo ==== [2/3] solve ====
echo.
cd /d "%SS%"
%NODE% "%ROOT%solve-live.mjs" --time=60000 --print=steps

echo.
echo ==== [3/3] open replay page ====
start "" "http://127.0.0.1:8099/web/index.html?file=data/live.json"
echo.
echo If the page cannot load: run  -  start-server.bat  -  first, then refresh.
echo In the page click "flat", then step with the arrow button; the spotlight marks the next card.
echo.
pause
