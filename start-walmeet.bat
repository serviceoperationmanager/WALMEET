@echo off
title WALMEET Video Meeting Server
cd /d "%~dp0"
echo Starting WALMEET Server...
start "" http://localhost:3000
node server.js
pause
