@echo off
title Update Meeting Tool (WALMEET) from GitHub
cd /d "%~dp0"
echo Pulling latest updates from GitHub...
git pull origin main
echo Installing/updating dependencies...
npm install
echo.
echo Update complete! Double-click start-walmeet.bat to launch.
pause
