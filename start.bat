@echo off
setlocal
title Sprout - Local Server
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo Windows PowerShell is required to set up and start Sprout.
  pause
  exit /b 1
)
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
set "SPROUT_EXIT=%ERRORLEVEL%"
if not "%SPROUT_EXIT%"=="0" (
  echo.
  echo Sprout could not start. See the error above, then try again.
  pause
)
exit /b %SPROUT_EXIT%
