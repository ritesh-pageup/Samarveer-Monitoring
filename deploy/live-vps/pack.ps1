<#
.SYNOPSIS
  Packs what the VPS needs into dist\samarveer-vps.tar.gz: live-vps (setup.sh, compose), live-server, and for the
  panel admin-web + server-core + .dockerignore. No node_modules, builds, tests or env files (secrets travel separately:
  panel.env, see README.md).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\live-vps\pack.ps1
  scp dist\samarveer-vps.tar.gz root@203.0.113.10:/opt/
#>
param([string]$Out)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # the Monitoring folder
if (-not $Out) { $Out = Join-Path $root 'dist\samarveer-vps.tar.gz' }
# Stage next to the output (not %TEMP%: the C: drive may be full).
$stage = Join-Path (Split-Path -Parent $Out) '.stage-samarveer-vps'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage, (Split-Path -Parent $Out) | Out-Null

function Copy-Tree([string]$From, [string]$To, [string[]]$ExcludeDirs, [string[]]$ExcludeFiles) {
  $args = @((Join-Path $root $From), (Join-Path $stage $To), '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
  if ($ExcludeDirs) { $args += '/XD'; $args += $ExcludeDirs }
  if ($ExcludeFiles) { $args += '/XF'; $args += $ExcludeFiles }
  & robocopy.exe @args | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying $From failed (robocopy $LASTEXITCODE)" }
}

# Env files: everything except the two examples stays behind (.env, .env.local, .env.production.local, ...).
$noEnv = @('.env', '.env.local', '.env.*.local', '.env.development', '.env.production', '*.log')
Copy-Tree 'live-server' 'live-server' @('node_modules', 'test') $noEnv
Copy-Tree 'deploy\live-vps' 'live-vps' @('local-test') (@('panel.env', 'turnserver.conf') + $noEnv)
Copy-Tree 'deploy\dev-live-vps' 'dev-live-vps' @() (@('panel.env', 'turnserver.conf', 's3.json') + $noEnv)
Copy-Tree 'admin-web' 'admin-web' @('node_modules', '.next', '.next-check', '.next-e2e') $noEnv
Copy-Tree 'server-core' 'server-core' @('node_modules', 'test') $noEnv
Copy-Item (Join-Path $root '.dockerignore') $stage

$leaked = Get-ChildItem $stage -Recurse -Force -File | Where-Object { $_.Name -like '.env*' -and $_.Name -notlike '*.example' }
if ($leaked) { throw "Refusing to pack env files: $($leaked.FullName -join ', ')" }

if (Test-Path $Out) { Remove-Item $Out -Force }
& tar.exe -czf $Out -C $stage .
if ($LASTEXITCODE -ne 0) { throw 'tar failed' }
Remove-Item $stage -Recurse -Force
$mb = [math]::Round((Get-Item $Out).Length / 1MB, 1)
Write-Host "Packed $Out ($mb MB)" -ForegroundColor Green
Write-Host 'Next (see deploy\live-vps\README.md):'
Write-Host '  scp dist\samarveer-vps.tar.gz root@<VPS-IP>:/opt/'
Write-Host '  scp admin-web\.env.production.local root@<VPS-IP>:/opt/samarveer-panel.env      (only when hosting the panel)'
