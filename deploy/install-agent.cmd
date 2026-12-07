@echo off
setlocal EnableExtensions
rem ===========================================================================================
rem  PageUp Monitoring Agent - one-click install / upgrade.
rem  Put this file next to PageUpMonitoringAgent-<version>.msi and double-click it.
rem  It asks for administrator rights, then installs silently. The PC appears in the panel under
rem  Devices as "unassigned": an admin assigns its employee there (until then: status only,
rem  no screenshots, no live view). On a PC that already has the agent it upgrades it.
rem  KEEP THIS FILE PRIVATE: it contains the enrollment key.
rem ===========================================================================================
set "SERVER=https://pageup-monitoring.azurewebsites.net"
set "ENROLLMENTKEY=PUT-THE-ENROLLMENT-KEY-HERE"
set "MSI="
for %%F in ("%~dp0PageUpMonitoringAgent-*.msi") do set "MSI=%%~fF"
set "LOG=%TEMP%\pageup-install.log"

rem --- administrator rights (UAC prompt) ---------------------------------------------------
net session >nul 2>&1
if errorlevel 1 (
  echo Asking for administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo  PageUp Monitoring Agent - install
echo  ---------------------------------
if not defined MSI (
  echo  No PageUpMonitoringAgent-*.msi found next to this file ^(%~dp0^).
  goto :end
)
echo  Installer: %MSI%

sc query PageUpMonitoringAgent >nul 2>&1
if not errorlevel 1 (
  echo  The agent is already installed on this PC: upgrading it ^(its registration and employee are kept^).
  set "PROPS="
  goto :run
)
if "%ENROLLMENTKEY%"=="PUT-THE-ENROLLMENT-KEY-HERE" (
  echo  This file is not set up yet: edit it and set ENROLLMENTKEY.
  goto :end
)
echo  Installing on %COMPUTERNAME% ...
echo  The employee using this PC must be informed of monitoring under the company monitoring policy.
set PROPS=SERVER="%SERVER%" ENROLLMENTKEY="%ENROLLMENTKEY%"

:run
set /a TRY=0
:install
set /a TRY+=1
start "" /wait msiexec /i "%MSI%" /qn /norestart /l*v "%LOG%" %PROPS%
set "RC=%errorlevel%"
if "%RC%"=="0" goto :ok
if "%RC%"=="3010" goto :ok
rem A first connection can fail once on a fresh PC: retry once after a short wait.
if "%RC%"=="1603" if %TRY% lss 2 (
  echo  First attempt failed ^(1603^), retrying in 10 seconds...
  timeout /t 10 /nobreak >nul
  goto :install
)
echo.
echo  INSTALL FAILED ^(code %RC%^).
echo  The reason is in Event Viewer: Windows Logs ^> Application, source "PageUp Monitoring Setup".
echo  Log: %LOG%
findstr /i /c:"returned actual error code" /c:"Error 1" /c:"First install needs" "%LOG%"
goto :end

:ok
timeout /t 5 /nobreak >nul
sc query PageUpMonitoringAgent | find "RUNNING" >nul
if errorlevel 1 (
  echo  Installed, but the service is not running yet. Check: sc query PageUpMonitoringAgent
) else (
  echo.
  echo  DONE. The agent is installed and running on %COMPUTERNAME%.
  echo  Next: in the panel, Devices, assign %COMPUTERNAME% to its employee.
)

:end
echo.
pause
