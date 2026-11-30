@echo off
chcp 65001 >nul
title replay server 127.0.0.1:8099
setlocal
set SS=C:\Users\Echo\Desktop\WorkBuddy\sheepscope
set NODE=node
if exist "C:\nvm4w\nodejs\node.exe" set NODE=C:\nvm4w\nodejs\node.exe

cd /d "%SS%"
echo replay server started. keep this window open.
echo   board  http://127.0.0.1:8099/web/index.html?file=data/live.json
echo   wizard http://127.0.0.1:8099/web/pipeline.html
echo.
%NODE% web/serve.mjs --port=8099
pause
