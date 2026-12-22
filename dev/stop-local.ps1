<#
.SYNOPSIS
  Stops the local admin-web and consumer started by start-local.ps1. -Docker also stops LocalStack and the
  live-view signaling + TURN containers.
  The Samarveer database is never stopped here (it belongs to samarveer-auto-parts-backend).
#>
param([switch]$Docker, [switch]$Quiet)
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root '.devrun\pids.json'
if (Test-Path $pidFile) {
  $pids = Get-Content $pidFile -Raw | ConvertFrom-Json
  foreach ($prop in $pids.PSObject.Properties) {
    if (Get-Process -Id $prop.Value -ErrorAction SilentlyContinue) {
      & taskkill.exe /PID $prop.Value /T /F 2>&1 | Out-Null   # /T: also the node child processes
      if (-not $Quiet) { Write-Host "Stopped $($prop.Name)" }
    }
  }
  Remove-Item $pidFile
}
# Anything else still holding the panel port (e.g. started by hand)
Get-NetTCPConnection -State Listen -LocalPort 3100 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
if ($Docker) {
  Push-Location $root
  try { & docker compose -f docker-compose.dev.yml down 2>&1 | Out-Null } finally { Pop-Location }
  if (-not $Quiet) { Write-Host 'Stopped LocalStack and the live-view server (fake SQS/S3 contents are discarded; the Samarveer DB keeps running)' }
}
