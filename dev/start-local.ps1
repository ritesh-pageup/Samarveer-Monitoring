<#
.SYNOPSIS
  Runs the monitoring server stack on this PC for testing - no AWS account needed.

.DESCRIPTION
  Database:  the ONE Samarveer database (samarveer-auto-parts-backend\docker-compose.local.yml, port 5433).
             admin-web's migrations add the "monitoring" schema to it; Samarveer's own tables are not changed.
  Docker:    LocalStack fake SQS/S3 (localhost:54566), and the self-hosted live-view server: signaling
             (live-server, :8097) + TURN (coturn, :3478), as on the VPS but without HTTPS
  Node:      admin-web (http://localhost:3100) and the consumer, each in its own window

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File dev\start-local.ps1
#>
param(
  [string]$SamarveerDir = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'samarveer-auto-parts-backend'),
  [string]$SamarveerUrl = 'http://localhost:8090',
  [switch]$SkipBuild,    # ignored (kept for old command lines): admin-web now runs in dev mode, no build step
  [switch]$Hidden        # no windows; logs go to .devrun\*.log
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$devrun = Join-Path $root '.devrun'
New-Item -ItemType Directory -Force -Path $devrun | Out-Null

$Endpoint = 'http://localhost:54566'
$Bucket = 'monitoring-shots-local'
$Queue = 'monitoring-events'

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
# Run a native command; PowerShell 5.1 would treat its stderr as an error, so judge by exit code.
function Run([string]$Exe, [string[]]$Arguments, [string]$Dir = $root, [switch]$Quiet) {
  Push-Location $Dir
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $out = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prev; Pop-Location }
  if ($code -ne 0) { throw "$Exe $($Arguments -join ' ') failed (exit $code):`n$($out -join "`n")" }
  if (-not $Quiet) { $out | ForEach-Object { Write-Host "   $_" } }
}
function EnvValue([string]$File, [string]$Name) {
  $m = Select-String -Path $File -Pattern "^$Name=(.*)$" | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value.Trim() } else { return $null }
}
# Set NAME=value in an env file (replace the line, or append it). UTF-8 without BOM.
function SetEnvValue([string]$File, [string]$Name, [string]$Value) {
  $lines = if (Test-Path $File) { @(Get-Content $File) } else { @() }
  $found = $false
  $lines = $lines | ForEach-Object { if ($_ -match "^$Name=") { $found = $true; "$Name=$Value" } else { $_ } }
  if (-not $found) { $lines = @($lines) + "$Name=$Value" }
  [IO.File]::WriteAllText($File, (($lines -join "`r`n") + "`r`n"))
}

# --- 1. The Samarveer database ---------------------------------------------------------------
Step 'Samarveer database (the one shared DB)'
$samEnv = Join-Path $SamarveerDir '.env'
if (-not (Test-Path $samEnv)) { throw "Samarveer .env not found at $samEnv (pass -SamarveerDir)." }
$DbUrl = EnvValue $samEnv 'DATABASE_URL'
$DbSsl = EnvValue $samEnv 'DB_SSL_MODE'
if (-not $DbUrl) { throw "DATABASE_URL is not set in $samEnv" }
$dbHost = ([Uri]($DbUrl -replace '^postgres(ql)?://', 'http://')).Host
Write-Host "   DATABASE_URL host: $dbHost (from Samarveer .env)"
$samCompose = Join-Path $SamarveerDir 'docker-compose.local.yml'
if ($dbHost -in 'localhost', '127.0.0.1' -and (Test-Path $samCompose)) {
  Run 'docker' @('info', '--format', '{{.ServerVersion}}') -Quiet
  Run 'docker' @('compose', '-f', $samCompose, 'up', '-d') -Dir $SamarveerDir -Quiet
  $deadline = (Get-Date).AddSeconds(60)
  do {
    Start-Sleep -Seconds 1
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    & docker exec samarveer-local-postgres-1 pg_isready -U samarveer 2>&1 | Out-Null; $pgOk = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $prev
  } until ($pgOk -or (Get-Date) -gt $deadline)
  if (-not $pgOk) { throw 'Samarveer Postgres did not become ready in 60 s.' }
  Write-Host '   running (docker-compose.local.yml)'
}

# --- 2. LocalStack (fake SQS + S3) -----------------------------------------------------------
Step 'LocalStack: fake SQS + S3'
Run 'docker' @('compose', '-f', 'docker-compose.dev.yml', 'up', '-d', '--remove-orphans', 'localstack') -Quiet
$deadline = (Get-Date).AddSeconds(60)
do {
  Start-Sleep -Seconds 1
  try { $ls = Invoke-RestMethod "$Endpoint/_localstack/health" -TimeoutSec 2 } catch { $ls = $null }
  $lsOk = $ls -and $ls.services.sqs -in 'available', 'running' -and $ls.services.s3 -in 'available', 'running'
} until ($lsOk -or (Get-Date) -gt $deadline)
if (-not $lsOk) { throw 'LocalStack did not become ready in 60 s.' }
$env:AWS_ACCESS_KEY_ID = 'test'; $env:AWS_SECRET_ACCESS_KEY = 'test'   # LocalStack accepts any keys
& (Join-Path $root 'infra\sqs-setup.ps1') -QueueName $Queue -EndpointUrl $Endpoint *> $null
& (Join-Path $root 'infra\s3-setup.ps1') -Bucket $Bucket -EndpointUrl $Endpoint *> $null
Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY -ErrorAction SilentlyContinue
Write-Host "   queue $Queue, bucket $Bucket"

# --- 3. Node packages (Windows builds; also replaces anything installed from WSL) ------------
foreach ($pkg in 'server-core', 'admin-web', 'consumer') {
  $dir = Join-Path $root $pkg
  $marker = Join-Path $dir 'node_modules\.windows-install'
  if (-not (Test-Path $marker)) {
    Step "npm install ($pkg)"
    if (Test-Path (Join-Path $dir 'node_modules')) { Remove-Item (Join-Path $dir 'node_modules') -Recurse -Force }
    Run 'npm.cmd' @('install', '--no-audit', '--no-fund') -Dir $dir -Quiet
    New-Item -ItemType File -Force -Path $marker | Out-Null
  }
}

# --- 4. Env files: created once, DATABASE_URL always kept equal to Samarveer's -----------------
Step 'Env files'
$adminEnv = Join-Path $root 'admin-web\.env.local'
$consumerEnv = Join-Path $root 'consumer\.env'
$aws = [ordered]@{
  AWS_REGION = 'ap-south-1'; AWS_ACCESS_KEY_ID = 'test'; AWS_SECRET_ACCESS_KEY = 'test'
  SQS_QUEUE_URL = "$Endpoint/000000000000/$Queue"; SQS_ENDPOINT = $Endpoint
  S3_BUCKET = $Bucket; S3_ENDPOINT = $Endpoint
}
if (-not (Test-Path $adminEnv)) {
  foreach ($k in $aws.Keys) { SetEnvValue $adminEnv $k $aws[$k] }
  SetEnvValue $adminEnv 'ENROLLMENT_KEY' 'local-dev-key'
  SetEnvValue $adminEnv 'SCREENSHOT_INTERVAL_SECONDS' '60'   # the minimum, so screenshots show up quickly
  SetEnvValue $adminEnv 'IDLE_THRESHOLD_SECONDS' '30'        # the minimum, so idle shows up quickly
  Write-Host '   wrote admin-web\.env.local'
}
if (-not (Test-Path $consumerEnv)) {
  foreach ($k in $aws.Keys) { SetEnvValue $consumerEnv $k $aws[$k] }
  SetEnvValue $consumerEnv 'PURGE_INTERVAL_MS' '60000'
  Write-Host '   wrote consumer\.env'
}
# Panel login (Phase 4): Samarveer logins, checked by the local Samarveer backend; cookie over plain http.
if (-not (EnvValue $adminEnv 'SESSION_SECRET')) {
  $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  SetEnvValue $adminEnv 'SESSION_SECRET' ([Convert]::ToBase64String($bytes))
}
SetEnvValue $adminEnv 'SAMARVEER_API_URL' $SamarveerUrl
SetEnvValue $adminEnv 'SESSION_COOKIE_SECURE' 'false'
# Live view: the self-hosted signaling + TURN server in Docker (no AWS). Secrets are made once; the address is this
# PC's LAN IP, refreshed every run, so agents on other LAN PCs can stream too. (LIVE_PROVIDER=kvs in .env.local
# switches back to Amazon KVS, which needs KVS_AWS_PROFILE.)
function NewSecret { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ([Convert]::ToBase64String($b) -replace '[^A-Za-z0-9]', '') }
if (-not (EnvValue $adminEnv 'LIVE_SIGNALING_SECRET')) { SetEnvValue $adminEnv 'LIVE_SIGNALING_SECRET' (NewSecret) }
if (-not (EnvValue $adminEnv 'LIVE_TURN_SECRET')) { SetEnvValue $adminEnv 'LIVE_TURN_SECRET' (NewSecret) }
$LanIp = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $LanIp) { $LanIp = '127.0.0.1' }
SetEnvValue $adminEnv 'LIVE_SIGNALING_URL' "ws://${LanIp}:8097/signal"
SetEnvValue $adminEnv 'LIVE_TURN_HOST' $LanIp
foreach ($f in $adminEnv, $consumerEnv) {
  SetEnvValue $f 'DATABASE_URL' $DbUrl
  if ($DbSsl) { SetEnvValue $f 'DB_SSL_MODE' $DbSsl }
}
Write-Host '   DATABASE_URL = Samarveer DATABASE_URL in admin-web and consumer'

# --- 4b. Live view server (signaling + TURN) ------------------------------------------------
Step 'Live view server: signaling + TURN'
$env:LIVE_SIGNALING_SECRET = EnvValue $adminEnv 'LIVE_SIGNALING_SECRET'
$env:LIVE_TURN_SECRET = EnvValue $adminEnv 'LIVE_TURN_SECRET'
$env:LIVE_HOST_IP = $LanIp
try {
  # --force-recreate on coturn: it takes the (possibly changed) LAN IP from its command line.
  Run 'docker' @('compose', '-f', 'docker-compose.dev.yml', 'up', '-d', '--build', 'live-signaling') -Quiet
  Run 'docker' @('compose', '-f', 'docker-compose.dev.yml', 'up', '-d', '--force-recreate', 'live-turn') -Quiet
} finally {
  Remove-Item Env:LIVE_SIGNALING_SECRET, Env:LIVE_TURN_SECRET, Env:LIVE_HOST_IP -ErrorAction SilentlyContinue
}
$deadline = (Get-Date).AddSeconds(30)
do {
  Start-Sleep -Seconds 1
  try { $sig = Invoke-RestMethod 'http://localhost:8097/health' -TimeoutSec 2 } catch { $sig = $null }
} until ($sig -eq 'ok' -or (Get-Date) -gt $deadline)
if ($sig -ne 'ok') { throw 'The live-view signaling server did not start on :8097 (docker compose -f docker-compose.dev.yml logs live-signaling).' }
Write-Host "   signaling ws://${LanIp}:8097/signal, TURN ${LanIp}:3478"

# --- 5. Monitoring schema in the Samarveer DB ------------------------------------------------
Step 'Migrations (monitoring schema)'
Run 'npm.cmd' @('run', 'migrate', '--silent') -Dir (Join-Path $root 'admin-web')

# --- 6. Build + start -----------------------------------------------------------------------
& (Join-Path $PSScriptRoot 'stop-local.ps1') -Quiet   # stop a previous run's servers, keep Docker
# admin-web runs with `next dev`, NOT build + `next start`: a production server loads admin-web\.env.production.local
# BEFORE .env.local, so a local `next start` silently used the PRODUCTION database, queue and secrets. `next dev`
# loads only .env.local. A leftover production build in .next confuses `next dev`, so remove it.
$nextDir = Join-Path $root 'admin-web\.next'
if (Test-Path (Join-Path $nextDir 'BUILD_ID')) { Remove-Item $nextDir -Recurse -Force }

Step 'Starting admin-web and consumer'
$pids = @{}
foreach ($svc in @(@{ Name = 'admin-web'; Title = 'Monitoring admin-web :3100' }, @{ Name = 'consumer'; Title = 'Monitoring consumer' })) {
  $dir = Join-Path $root $svc.Name
  $log = Join-Path $devrun "$($svc.Name).log"
  $npm = if ($svc.Name -eq 'admin-web') { 'npm.cmd run dev' } else { 'npm.cmd start' }
  $cmd = "`$Host.UI.RawUI.WindowTitle = '$($svc.Title)'; Set-Location '$dir'; $npm"
  if ($Hidden) {
    $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-Command', "$cmd *> '$log'" -WindowStyle Hidden -PassThru
  } else {
    $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-NoExit', '-Command', $cmd -PassThru
  }
  $pids[$svc.Name] = $p.Id
}
$pids | ConvertTo-Json | Set-Content (Join-Path $devrun 'pids.json')

$deadline = (Get-Date).AddSeconds(120)   # next dev compiles the route on first request
do {
  Start-Sleep -Seconds 1
  try { $r = Invoke-WebRequest 'http://localhost:3100/api/agent/heartbeat' -Method Post -UseBasicParsing -TimeoutSec 2 } catch { $r = $_.Exception.Response }
} until ($r -or (Get-Date) -gt $deadline)
if (-not $r) { throw 'admin-web did not start on :3100 - check its window / .devrun\admin-web.log' }

$key = EnvValue $adminEnv 'ENROLLMENT_KEY'
Write-Host ''
Write-Host 'Local stack is running.' -ForegroundColor Green
Write-Host "  Panel:  http://localhost:3100   (sign in with a Samarveer HRMS admin login; needs the Samarveer backend running)"
Write-Host "  DB:     the Samarveer database ($dbHost) - monitoring tables are in its ""monitoring"" schema"
Write-Host "  Live:   signaling ws://${LanIp}:8097/signal + TURN ${LanIp}:3478 (Docker; allow them in Windows Firewall for other LAN PCs)"
Write-Host ''
Write-Host "Next: start the Samarveer backend ($SamarveerUrl) if it isn't running, then put an agent on this PC:"
Write-Host '  quick, no admin:   powershell -ExecutionPolicy Bypass -File dev\run-agent.ps1'
Write-Host '  real service (Administrator PowerShell):'
Write-Host "    dist\agent\Samarveer.Monitoring.Setup.exe --server http://localhost:3100 --samarveer $SamarveerUrl --enrollment-key $key"
Write-Host ''
Write-Host 'Stop:  powershell -ExecutionPolicy Bypass -File dev\stop-local.ps1 [-Docker]'
