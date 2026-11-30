@echo off
chcp 65001 >nul
title WMPF debugger (keep this window open)
setlocal
set WMPF=C:\Users\Echo\Desktop\WorkBuddy\WMPFDebugger
set NODE=node
if exist "C:\nvm4w\nodejs\node.exe" set NODE=C:\nvm4w\nodejs\node.exe

cd /d "%WMPF%"
echo Starting debug server ...
echo   debug : ws://localhost:9421
echo   cdp   : ws://localhost:16200
echo.
echo ORDER MATTERS: start this FIRST, then open the mini game.
echo Keep this window open while playing.
echo.
%NODE% node_modules\tsx\dist\cli.mjs src/index.ts --cdp-port 16200
pause
