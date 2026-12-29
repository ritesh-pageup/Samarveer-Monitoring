@echo off
setlocal EnableExtensions
rem ===========================================================================================
rem  Samarveer Monitoring Agent - one-click install / upgrade.
rem  Put this file next to SamarveerMonitoringAgent-<version>.msi and double-click it.
rem  It asks for administrator rights, then installs silently. The PC appears in the panel under
rem  Devices as "unassigned": an admin assigns its employee there (until then: status only,
rem  no screenshots, no live view). On a PC that already has the agent it upgrades it.
rem  KEEP THIS FILE PRIVATE: it contains the enrollment key.
rem ===========================================================================================
set "SERVER=https://srv2302222.hstgr.cloud:8081"
set "ENROLLMENTKEY=G0DHoeh1xrovX7YvrXip1sns-7dCbG47-aHN9Pbnu_hdIbRs"
set "MSI="
for %%F in ("%~dp0SamarveerMonitoringAgent-*.msi") do set "MSI=%%~fF"
set "LOG=%TEMP%\samarveer-install.log"

rem --- administrator rights (UAC prompt) ---------------------------------------------------
rem (No paths inside ( ) blocks in this file: a folder such as "Download (1)" would end the block early.)
net session >nul 2>&1
if not errorlevel 1 goto :admin
echo Asking for administrator rights...
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
:admin

echo.
echo  Samarveer Monitoring Agent - install
echo  ------------------------------------
if defined MSI goto :havemsi
echo  No SamarveerMonitoringAgent-*.msi found next to this file: %~dp0
goto :end
:havemsi
echo  Installer: %MSI%

rem An upgrade passes only SERVER: the saved enrollment key is reused. A PC registered with another server address
rem moves to SERVER; the device and its employee are kept (they are tied to the PC's MachineGuid, not to the address).
sc query SamarveerMonitoringAgent >nul 2>&1
if not errorlevel 1 goto :upgrade
if "%ENROLLMENTKEY%"=="PUT-THE-ENROLLMENT-KEY-HERE" (
  echo  This file is not set up yet: edit it and set ENROLLMENTKEY.
  goto :end
)
echo  Installing on %COMPUTERNAME% ...
echo  The employee using this PC must be informed of monitoring under the company monitoring policy.
set PROPS=SERVER="%SERVER%" ENROLLMENTKEY="%ENROLLMENTKEY%"
goto :run

:upgrade
echo  The agent is already installed on this PC: upgrading it ^(its registration and employee are kept^).
set PROPS=SERVER="%SERVER%"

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
echo  The reason is in Event Viewer: Windows Logs ^> Application, source "Samarveer Monitoring Setup".
echo  Log: %LOG%
findstr /i /c:"returned actual error code" /c:"Error 1" /c:"First install needs" "%LOG%"
goto :end

:ok
timeout /t 5 /nobreak >nul
sc query SamarveerMonitoringAgent | find "RUNNING" >nul
if errorlevel 1 (
  echo  Installed, but the service is not running yet. Check: sc query SamarveerMonitoringAgent
) else (
  echo.
  echo  DONE. The agent is installed and running on %COMPUTERNAME%.
  echo  Next: in the panel, Devices, assign %COMPUTERNAME% to its employee.
)

:end
echo.
pause
