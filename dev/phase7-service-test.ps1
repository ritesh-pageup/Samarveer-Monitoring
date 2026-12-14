<#
.SYNOPSIS
  Phase 7 acceptance test of the REAL Windows service, installed from the signed MSI. Run elevated.
  Writes results to .devrun\phase7\results.txt. Coordinates with the (non-elevated) test driver through
  flag files in .devrun\phase7: installed.flag -> (driver tests) -> proceed.flag -> kill/lock/uninstall -> done.flag.

.PARAMETER Msi       Signed MSI to test (default: newest dist\SamarveerMonitoringAgent-*.msi)
.PARAMETER KeepInstalled  Skip the uninstall step at the end.
#>
param([string]$Msi, [switch]$KeepInstalled, [string]$EmployeeNo = 'SAMARVEER/002', [switch]$WaitForDriver)
$ErrorActionPreference = 'Continue'

# Not elevated? Relaunch elevated (UAC prompt) with the same arguments, in its own window.
$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', "`"$PSCommandPath`"")
  if ($Msi) { $argList += @('-Msi', "`"$Msi`"") }
  if ($KeepInstalled) { $argList += '-KeepInstalled' }
  if ($WaitForDriver) { $argList += '-WaitForDriver' }
  $argList += @('-EmployeeNo', "`"$EmployeeNo`"")
  Write-Host 'Not elevated: relaunching as Administrator (approve the UAC prompt)...'
  Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
  exit 0
}
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root '.devrun\phase7'
New-Item -ItemType Directory -Force -Path $out | Out-Null
Get-ChildItem $out -Filter *.flag -ErrorAction SilentlyContinue | Remove-Item -Force
$results = Join-Path $out 'results.txt'
Set-Content $results "Phase 7 service test $(Get-Date -Format o)"
function Log([string]$m) { Add-Content $results $m; Write-Host $m }
function Check([string]$name, [bool]$ok, [string]$detail = '') { Log ("[{0}] {1}{2}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $name, $(if ($detail) { " - $detail" } else { '' })) }
function WaitFlag([string]$name, [int]$seconds) { $f = Join-Path $out $name; $t = (Get-Date).AddSeconds($seconds); while (-not (Test-Path $f) -and (Get-Date) -lt $t) { Start-Sleep 2 }; Test-Path $f }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Check 'running elevated' $isAdmin
if (-not $isAdmin) { exit 1 }
if (-not $Msi) { $Msi = Get-ChildItem (Join-Path $root 'dist') -Filter 'SamarveerMonitoringAgent-*.msi' | Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName }
$svcName = 'SamarveerMonitoringAgent'
$installDir = Join-Path $env:ProgramFiles 'Samarveer\Monitoring'
$dataDir = Join-Path $env:ProgramData 'Samarveer\Monitoring'
$sig = Get-AuthenticodeSignature $Msi
Log "MSI: $Msi (signer: $($sig.SignerCertificate.Subject))"

# --- 1. install ----------------------------------------------------------------------------------
$p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList @('/i', "`"$Msi`"", '/qn', '/norestart', '/l*v', "`"$out\install.log`"",
  'SERVER=http://localhost:3100', 'SAMARVEER=http://localhost:8090', 'ENROLLMENTKEY=local-dev-key', "EMPLOYEENO=$EmployeeNo")
Check 'silent MSI install' ($p.ExitCode -eq 0) "msiexec exit $($p.ExitCode) (log: install.log)"
$logText = Get-Content "$out\install.log" -Raw -ErrorAction SilentlyContinue
Check 'enrollment key not in MSI log' (-not ($logText -match 'local-dev-key'))

# --- 2. service checks ---------------------------------------------------------------------------
Start-Sleep 5
$svc = Get-CimInstance Win32_Service -Filter "Name='$svcName'"
Check 'service installed' ($null -ne $svc)
Check 'service running' ($svc.State -eq 'Running') $svc.State
Check 'auto-start' ($svc.StartMode -eq 'Auto') $svc.StartMode
Check 'runs as LocalSystem' ($svc.StartName -eq 'LocalSystem') $svc.StartName
Check 'binary in Program Files' ($svc.PathName -like "*$installDir*") $svc.PathName
$qf = (sc.exe qfailure $svcName) -join ' '
Check 'recovery: restart actions' ($qf -match 'RESTART -- Delay = 5000' -and $qf -match 'RESTART -- Delay = 60000') (($qf -replace '\s+', ' ').Substring(0, [Math]::Min(220, ($qf -replace '\s+', ' ').Length)))
$qff = (sc.exe qfailureflag $svcName) -join ' '
Check 'recovery also on non-zero exit (failureflag)' ($qff -match 'FAILURE_ACTIONS_ON_NONCRASH_FAILURES:\s+TRUE')
$sd = ((sc.exe sdshow $svcName) -join '').Trim()
Log "service SDDL: $sd"
$userAces = [regex]::Matches($sd, '\(A;;([A-Z]*);;;(IU|SU|AU)\)') | ForEach-Object { $_.Groups[1].Value }
Check 'users cannot start/stop/pause/configure (no RP/WP/DT/DC in IU/SU/AU)' (@($userAces | Where-Object { $_ -match 'RP|WP|DT|DC|SD|WD|WO' }).Count -eq 0 -and $userAces.Count -gt 0) ($userAces -join ',')
$acl = Get-Acl $dataDir
$who = $acl.Access | ForEach-Object { "$($_.IdentityReference):$($_.FileSystemRights)" }
Check 'ProgramData folder: SYSTEM + Administrators only' ((@($acl.Access | Where-Object { $_.IdentityReference -notmatch 'SYSTEM|Administrators' }).Count -eq 0) -and $acl.AreAccessRulesProtected) ($who -join '; ')
Check 'device config written' (Test-Path (Join-Path $dataDir 'agent.json'))
$cfg = Get-Content (Join-Path $dataDir 'agent.json') -Raw | ConvertFrom-Json
Check 'device token stored DPAPI-protected, not plain' ($cfg.deviceTokenProtected -and -not ($cfg.PSObject.Properties.Name -contains 'deviceToken')) "employee $($cfg.employeeName) [$($cfg.employeeNo)]"
$dirAcl = (Get-Acl $installDir).Access | Where-Object { $_.IdentityReference -match 'Users' } | ForEach-Object { "$($_.IdentityReference):$($_.FileSystemRights)" }
Check 'Program Files folder: users read/execute only' (@($dirAcl | Where-Object { $_ -match 'Write|Modify|FullControl' }).Count -eq 0) ($dirAcl -join '; ')
foreach ($f in Get-ChildItem $installDir -Filter *.exe) { $s = Get-AuthenticodeSignature $f.FullName; Check "signed: $($f.Name)" ($null -ne $s.SignerCertificate) $s.SignerCertificate.Subject }

# helper started by the service in the user's session, as the user
$helper = $null
for ($i = 0; $i -lt 30 -and -not $helper; $i++) { $helper = Get-CimInstance Win32_Process -Filter "Name='Samarveer.Monitoring.Helper.exe'" | Where-Object { $_.ExecutablePath -like "$installDir*" } | Select-Object -First 1; if (-not $helper) { Start-Sleep 2 } }
if ($helper) {
  $owner = Invoke-CimMethod -InputObject $helper -MethodName GetOwner
  Check 'helper running in the user session (not session 0)' ($helper.SessionId -ne 0) "session $($helper.SessionId), user $($owner.Domain)\$($owner.User)"
  Check 'helper runs as the interactive user, not SYSTEM' ($owner.User -ne 'SYSTEM') "$($owner.Domain)\$($owner.User)"
} else { Check 'helper started by the service' $false 'no helper process from Program Files after 60 s' }

# --- 3. hand over to the driver (standard-user checks, live view through the service) -------------
Set-Content (Join-Path $out 'installed.flag') (Get-Date -Format o)
if ($WaitForDriver) {
  Log 'Waiting for the driver tests (proceed.flag, up to 15 min)...'
  $null = WaitFlag 'proceed.flag' 900
}

# --- 4. kill -> service restarts ------------------------------------------------------------------
$before = (Get-CimInstance Win32_Service -Filter "Name='$svcName'").ProcessId
Stop-Process -Id $before -Force -ErrorAction SilentlyContinue
$restarted = $false; $after = 0
for ($i = 0; $i -lt 20; $i++) { Start-Sleep 1; $s = Get-CimInstance Win32_Service -Filter "Name='$svcName'"; if ($s.State -eq 'Running' -and $s.ProcessId -ne $before -and $s.ProcessId -ne 0) { $restarted = $true; $after = $s.ProcessId; $secs = $i + 1; break } }
Check 'service restarts after being killed' $restarted "pid $before -> $after after ~$secs s"
# helper killed by the user -> watchdog relaunches it
$h = Get-CimInstance Win32_Process -Filter "Name='Samarveer.Monitoring.Helper.exe'" | Where-Object { $_.ExecutablePath -like "$installDir*" } | Select-Object -First 1
if ($h) {
  Stop-Process -Id $h.ProcessId -Force
  $back = $null
  for ($i = 0; $i -lt 30 -and -not $back; $i++) { Start-Sleep 1; $back = Get-CimInstance Win32_Process -Filter "Name='Samarveer.Monitoring.Helper.exe'" | Where-Object { $_.ExecutablePath -like "$installDir*" -and $_.ProcessId -ne $h.ProcessId } | Select-Object -First 1 }
  Check 'helper relaunched after being killed' ($null -ne $back) "pid $($h.ProcessId) -> $($back.ProcessId)"
}

# --- 5. lock / unlock (needs the person at the PC) -------------------------------------------------
Add-Type -AssemblyName System.Windows.Forms
$lockStart = Get-Date
$r = [System.Windows.Forms.MessageBox]::Show("Phase 7 test: please lock this PC now (Win+L), wait about 15 seconds, sign back in, then click OK.`n`nClick Cancel to skip this step.", 'Samarveer Monitoring - service test', 'OKCancel', 'Information')
Log "lock test window: $($lockStart.ToString('o')) .. $((Get-Date).ToString('o')) answer=$r"
if ($r -eq 'OK') {
  # The service records lock/unlock; give the events a moment to be sent, then show them from the local outbox/server.
  Start-Sleep 20
  Log 'lock step done: check Activity / monitoring.activity_events for lock + unlock in this window'
}
Set-Content (Join-Path $out 'locked.flag') "$($lockStart.ToString('o'))|$((Get-Date).ToString('o'))|$r"

# --- 6. uninstall -----------------------------------------------------------------------------------
if (-not $KeepInstalled) {
  if ($WaitForDriver) { $null = WaitFlag 'uninstall.flag' 300 }
  $p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList @('/x', "`"$Msi`"", '/qn', '/norestart', '/l*v', "`"$out\uninstall.log`"")
  Check 'silent MSI uninstall' ($p.ExitCode -eq 0) "msiexec exit $($p.ExitCode)"
  Start-Sleep 3
  Check 'service removed' ($null -eq (Get-Service $svcName -ErrorAction SilentlyContinue))
  Check 'Program Files folder removed' (-not (Test-Path $installDir))
  Check 'ProgramData folder removed' (-not (Test-Path $dataDir))
  Check 'no helper left running' ($null -eq (Get-CimInstance Win32_Process -Filter "Name='Samarveer.Monitoring.Helper.exe'" | Where-Object { $_.ExecutablePath -like "$installDir*" }))
}
Log 'DONE'
Set-Content (Join-Path $out 'done.flag') (Get-Date -Format o)
