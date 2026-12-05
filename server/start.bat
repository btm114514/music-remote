@echo off
setlocal
set "HERE=%~dp0"
set "PS="
for %%i in (powershell.exe) do if not defined PS if exist "%%~$PATH:i" set "PS=%%~$PATH:i"
if not defined PS if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS (
  echo [ERROR] Windows PowerShell not found. Please run start.ps1 manually.
  pause
  exit /b 1
)
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%HERE%start.ps1" %*
set "CODE=%ERRORLEVEL%"
endlocal & exit /b %CODE%
