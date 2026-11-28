@echo off
title Mayra PC Desktop Agent
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed on this PC.
  echo Please download and install Node.js LTS from https://nodejs.org/ and then double-click START-WINDOWS.bat again.
  pause
  exit /b 1
)

echo Starting Mayra PC Desktop Agent...
node "%~dp0mayra-pc-agent.mjs"
if %errorlevel% neq 0 (
  echo.
  echo Mayra PC Desktop Agent exited with an error.
  pause
)
