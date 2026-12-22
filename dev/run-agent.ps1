<#
.SYNOPSIS
  Quick agent test without installing the Windows service (no Administrator needed).

.DESCRIPTION
  Builds the agent into .devrun\agent, runs Setup (pick an employee from Samarveer's list), then runs the
  agent in this window with debug logs. Ctrl+C = clean stop (same path as a service stop).
  As a console app the helper starts directly in your session; the real service instead launches it with
  CreateProcessAsUser - test that with the Administrator install shown by start-local.ps1.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File dev\run-agent.ps1
  powershell -ExecutionPolicy Bypass -File dev\run-agent.ps1 -SkipSetup     # keep the same employee/device
#>
param(
  [string]$SamarveerUrl = 'http://localhost:8090',
  [string]$ServerUrl = 'http://localhost:3100',
  [switch]$SkipSetup,
  [switch]$SkipBuild,
  [int]$StopAfterSeconds = 0   # for unattended runs
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $root '.devrun\agent'
$data = Join-Path $root '.devrun\agent-data'

$svc = Get-Service -Name SamarveerMonitoringAgent -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -eq 'Running') {
  throw 'The installed SamarveerMonitoringAgent service is running on this PC. It is the same device, so the two would keep replacing each other''s token. Stop it first (Administrator: Stop-Service SamarveerMonitoringAgent) or uninstall it (Setup.exe --uninstall).'
}

# The local panel must be the dev server (dev\start-local.ps1 runs `next dev`). A `next start` on this port loads
# admin-web\.env.production.local, i.e. the PRODUCTION database: registering this PC there would change its real
# registration (and lock out the installed agent service).
if ($ServerUrl -match '^https?://(localhost|127\.0\.0\.1):(\d+)') {
  $listener = Get-NetTCPConnection -State Listen -LocalPort ([int]$Matches[2]) -ErrorAction SilentlyContinue | Select-Object -First 1
  $cmdLine = if ($listener) { (Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)").CommandLine } else { '' }
  if ($cmdLine -match 'next(\.js)?["\s\\/].*\sstart\b|next"?\s+start\b') {
    throw "The server on $ServerUrl is a production build (next start): it uses admin-web\.env.production.local, the PRODUCTION database. Close it and run dev\start-local.ps1 (it starts the local panel with next dev)."
  }
}

$adminEnv = Join-Path $root 'admin-web\.env.local'
if (-not (Test-Path $adminEnv)) { throw 'admin-web\.env.local not found - run dev\start-local.ps1 first.' }
$key = (Select-String -Path $adminEnv -Pattern '^ENROLLMENT_KEY=(.*)$').Matches[0].Groups[1].Value

if (-not $SkipBuild) {
  Write-Host '== Building agent (Service, Helper, Setup)' -ForegroundColor Cyan
  foreach ($p in 'Agent.Service', 'Agent.Helper', 'Agent.Setup') {
    $extra = @()
    if ($p -eq 'Agent.Setup') { $extra = @('-p:ApplicationManifest=') }   # dev build: no UAC elevation prompt
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = & dotnet publish (Join-Path $root "agent\$p\$p.csproj") -c Debug -o $bin --self-contained false -nologo -v q @extra 2>&1
    $code = $LASTEXITCODE; $ErrorActionPreference = $prev
    if ($code -ne 0) { throw "Build of $p failed:`n$($out -join "`n")" }
  }
}

if (-not $SkipSetup -or -not (Test-Path (Join-Path $data 'agent.json'))) {
  try { Invoke-RestMethod "$SamarveerUrl/api/public/employees" -TimeoutSec 10 | Out-Null }
  catch { throw "Samarveer backend not reachable at $SamarveerUrl - start it first (samarveer-auto-parts-backend: node server.js)." }
  Write-Host "`n== Setup: pick the employee for this PC" -ForegroundColor Cyan
  & (Join-Path $bin 'Samarveer.Monitoring.Setup.exe') --server $ServerUrl --samarveer $SamarveerUrl --enrollment-key $key `
    --no-service --data-dir $data
  if ($LASTEXITCODE -ne 0) { throw 'Setup did not complete.' }
}

Write-Host "`n== Agent running (debug logs). Screenshots start ~20 s in, then every interval. Ctrl+C to stop." -ForegroundColor Cyan
Write-Host "   Watch it at http://localhost:3100 and http://localhost:3100/screenshots`n"
$agentArgs = @("--DataDir=$data", '--Logging:LogLevel:Samarveer=Debug')
if ($StopAfterSeconds -gt 0) { $agentArgs += "--StopAfterSeconds=$StopAfterSeconds" }
& (Join-Path $bin 'Samarveer.Monitoring.Agent.exe') @agentArgs
