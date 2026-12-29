@echo off
setlocal EnableExtensions
rem ===========================================================================================
rem  Samarveer Monitoring Agent - uninstall (needs a one-time code from the panel).
rem  1. An admin opens the panel > Devices > this PC > "Uninstall code" (valid 60 min, one use).
rem  2. On this PC, double-click this file, approve the administrator prompt, enter the code.
rem  The agent is not listed in Settings > Apps: this file (or msiexec /x ... UNINSTALLKEY=) removes it.
rem ===========================================================================================
set "UPGRADECODE={6F2B9C3E-4D8A-4C61-9E5B-2A7D1C0F8B44}"
set "LOG=%TEMP%\samarveer-uninstall.log"

rem (No paths inside ( ) blocks in this file: a folder such as "Download (1)" would end the block early.)
net session >nul 2>&1
if not errorlevel 1 goto :admin
echo Asking for administrator rights...
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
:admin

echo.
echo  Samarveer Monitoring Agent - uninstall
echo  --------------------------------------
set "PRODUCT="
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "(New-Object -ComObject WindowsInstaller.Installer).RelatedProducts('%UPGRADECODE%') | Select-Object -First 1"`) do set "PRODUCT=%%P"
if not defined PRODUCT (
  echo  The agent is not installed on this PC ^(as an MSI^).
  goto :end
)

set "CODE=%~1"
if not defined CODE set /p "CODE=  One-time uninstall code from the panel (XXXX-XXXX-XXXX): "
if not defined CODE (
  echo  No code given; nothing was changed.
  goto :end
)

echo  Uninstalling %PRODUCT% from %COMPUTERNAME% ...
start "" /wait msiexec /x %PRODUCT% /qn /norestart /l*v "%LOG%" UNINSTALLKEY="%CODE%"
set "RC=%errorlevel%"
if "%RC%"=="0" (
  echo.
  echo  DONE. The agent was removed from %COMPUTERNAME%.
  goto :end
)
if "%RC%"=="3010" (
  echo  DONE. The agent was removed; restart the PC to finish.
  goto :end
)
echo.
echo  UNINSTALL REFUSED OR FAILED ^(code %RC%^). Nothing was removed.
echo  Usually: the code is wrong, expired ^(60 min^), already used, or for another PC - create a new one in the panel.
echo  Details: Event Viewer ^> Windows Logs ^> Application, source "Samarveer Monitoring Setup". Log: %LOG%

:end
echo.
pause
