@echo off
chcp 65001 >nul
title sheep-get auto play
setlocal
set ROOT=%~dp0
set NODE=node
if exist "C:\nvm4w\nodejs\node.exe" set NODE=C:\nvm4w\nodejs\node.exe

cd /d "%ROOT%"
%NODE% autoclick.mjs %*

echo.
echo Exit code: %ERRORLEVEL%
echo   --reset   restart current level first (free, uses local cached map)
echo   --dry     only print the plan, do not click
echo   --max=20  click at most 20 cards
echo.
pause
