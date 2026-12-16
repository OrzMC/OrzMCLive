@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-local.ps1" %*
echo.
echo Host runner exited with code %ERRORLEVEL%.
pause
