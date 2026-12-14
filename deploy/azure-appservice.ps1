<#
.SYNOPSIS
  Deploys admin-web (panel + agent API + background worker) to Azure App Service for Linux as ONE container.

.DESCRIPTION
  Safe to run again: it creates what is missing and updates the rest (new image, settings).
    1. checks the env file (variable names only are printed, never values)
    2. resource group, container registry (existing, or -CreateRegistry for a Basic one)
    3. builds the image IN AZURE with "az acr build" (no local Docker needed; .dockerignore keeps env files out)
    4. Linux App Service plan (B1 by default) and the web app, pulling from the registry with its managed identity
    5. Always On (the worker must never idle), HTTPS only, TLS 1.2+, FTP off, health check /api/health
    6. app settings from the env file (sent through a temp file that is deleted afterwards)
    7. restart, wait for /api/health
    8. optional custom domain with a free App Service managed certificate (-CustomDomain)

.EXAMPLE
  cd Monitoring
  powershell -ExecutionPolicy Bypass -File deploy\azure-appservice.ps1 -ResourceGroup samarveer-rg -AppName samarveer-monitoring -Registry samarveeracr

.EXAMPLE
  # later: add the custom domain (run once the DNS records it prints exist)
  powershell -ExecutionPolicy Bypass -File deploy\azure-appservice.ps1 -ResourceGroup samarveer-rg -AppName samarveer-monitoring -Registry samarveeracr -SkipBuild -CustomDomain monitor.example.com

.NOTES
  Needs Azure CLI 2.60+ and "az login". The signed-in account needs Contributor on the resource group and,
  for the registry pull permission, Owner or User Access Administrator on the registry (role assignment).
#>
param(
  [Parameter(Mandatory = $true)][string]$ResourceGroup,
  [Parameter(Mandatory = $true)][string]$AppName,      # https://<AppName>.azurewebsites.net (globally unique)
  [Parameter(Mandatory = $true)][string]$Registry,     # Azure Container Registry name (without .azurecr.io)
  [string]$Location = 'centralindia',
  [string]$PlanName = 'samarveer-monitoring-plan',
  [string]$Sku = 'B1',
  [string]$ImageName = 'samarveer-monitoring-web',
  [string]$ImageTag = (Get-Date -Format 'yyyyMMdd-HHmmss'),
  [string]$EnvFile,
  [string]$CustomDomain,
  # Identity = the app's managed identity gets AcrPull (needs an Owner once).
  # Token     = a registry token that can only pull $ImageName (a Contributor can set it up).
  [ValidateSet('Identity', 'Token')][string]$RegistryAuth = 'Identity',
  [string]$TokenName = 'samarveer-monitoring-pull',
  [switch]$CreateRegistry,
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $EnvFile) { $EnvFile = Join-Path $root 'admin-web\.env.production.local' }

function Step([string]$m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
# PowerShell 5.1 turns native stderr into a terminating error under 'Stop'; judge by exit code instead.
function Invoke-Az([string[]]$Arguments, [switch]$AllowFail) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & az @Arguments --only-show-errors 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0 -and -not $AllowFail) { throw "az $($Arguments[0..2] -join ' ') failed:`n$($out -join "`n")" }
  return ($out -join "`n").Trim()
}

# --- 1. env file ------------------------------------------------------------------------------------
Step "Reading $EnvFile (names only)"
if (-not (Test-Path $EnvFile)) { throw "Env file not found: $EnvFile" }
$settings = [ordered]@{}
foreach ($line in Get-Content $EnvFile) {
  $t = $line.Trim()
  if (-not $t -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
  $i = $t.IndexOf('=')
  $k = $t.Substring(0, $i).Trim()
  $v = $t.Substring($i + 1).Trim()
  if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) { $v = $v.Substring(1, $v.Length - 2) }
  else { $v = ($v -replace '\s+#.*$', '').Trim() }   # unquoted: drop an inline "  # comment" (as Node's --env-file does)
  if ($v -ne '') { $settings[$k] = $v }
}
$required = 'DATABASE_URL', 'SESSION_SECRET', 'ENROLLMENT_KEY', 'SAMARVEER_API_URL', 'AWS_REGION', 'SQS_QUEUE_URL', 'S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'
$missing = @($required | Where-Object { -not $settings.Contains($_) })
if ($missing.Count) { throw "Missing in the env file: $($missing -join ', ')" }
$forbidden = @('SQS_ENDPOINT', 'S3_ENDPOINT', 'KVS_AWS_PROFILE', 'INGEST_MODE', 'SESSION_COOKIE_SECURE' | Where-Object { $settings.Contains($_) })
if ($forbidden.Count) { throw "Remove these local-development settings from the env file first: $($forbidden -join ', ')" }
# Container settings for App Service.
$settings['WEBSITES_PORT'] = '3100'
$settings['WEBSITES_ENABLE_APP_SERVICE_STORAGE'] = 'false'
$settings['WEBSITES_CONTAINER_START_TIME_LIMIT'] = '300'
if (-not $settings.Contains('RUN_WORKER')) { $settings['RUN_WORKER'] = 'true' }
Write-Host "  $($settings.Count) settings: $(($settings.Keys | Sort-Object) -join ', ')"

# --- 2. account, resource group, registry -------------------------------------------------------------
Step 'Azure account'
$acct = Invoke-Az @('account', 'show', '--query', '[name, id]', '-o', 'tsv') -AllowFail
if ($LASTEXITCODE -ne 0) { throw 'Not signed in: run "az login" first.' }
Write-Host "  subscription: $($acct -replace "`r?`n", '  ')"

Step "Resource group $ResourceGroup"
$null = Invoke-Az @('group', 'show', '-n', $ResourceGroup) -AllowFail
if ($LASTEXITCODE -ne 0) { $null = Invoke-Az @('group', 'create', '-n', $ResourceGroup, '-l', $Location); Write-Host '  created' } else { Write-Host '  exists' }

Step "Container registry $Registry"
$acrId = Invoke-Az @('acr', 'show', '-n', $Registry, '--query', 'id', '-o', 'tsv') -AllowFail
if ($LASTEXITCODE -ne 0) {
  if (-not $CreateRegistry) { throw "Registry $Registry not found. Use an existing one (e.g. Samarveer's) or add -CreateRegistry for a new Basic registry (~US`$5/month)." }
  $null = Invoke-Az @('acr', 'create', '-g', $ResourceGroup, '-n', $Registry, '--sku', 'Basic', '-l', $Location, '--admin-enabled', 'false')
  $acrId = Invoke-Az @('acr', 'show', '-n', $Registry, '--query', 'id', '-o', 'tsv')
  Write-Host '  created (Basic)'
} else { Write-Host '  exists' }
$loginServer = Invoke-Az @('acr', 'show', '-n', $Registry, '--query', 'loginServer', '-o', 'tsv')
$image = "$loginServer/${ImageName}:$ImageTag"

# --- 3. build ------------------------------------------------------------------------------------------
if ($SkipBuild) {
  Step 'Skipping the build: using the image the app runs now (or :latest for a new app)'
  $image = "$loginServer/${ImageName}:latest"
} else {
  Step "Building $image in Azure (az acr build, a few minutes)"
  Push-Location $root
  try {
    # --no-logs, then wait for the run: streaming the log through PowerShell crashes the Azure CLI on Windows
    # ("'charmap' codec can't encode character", Next.js prints a triangle) while the build goes on in Azure.
    $queued = Invoke-Az @('acr', 'build', '--registry', $Registry, '--image', "${ImageName}:$ImageTag", '--image', "${ImageName}:latest",
      '--file', 'admin-web/Dockerfile', '--platform', 'linux/amd64', '--no-logs', '--query', 'runId', '-o', 'tsv', '.')
    $runId = ($queued -split "`r?`n" | Where-Object { $_ -match '^[a-z0-9]+$' } | Select-Object -Last 1)
    if (-not $runId) { throw "Could not start the build: $queued" }
    Write-Host "  build run $runId queued; waiting (usually 2-4 min) ..."
    $status = ''
    for ($i = 0; $i -lt 120; $i++) {
      Start-Sleep 10
      $status = Invoke-Az @('acr', 'task', 'show-run', '-r', $Registry, '--run-id', $runId, '--query', 'status', '-o', 'tsv') -AllowFail
      if ($status -notin 'Queued', 'Started', 'Running') { break }
      if ($i % 3 -eq 2) { Write-Host "  ... $status ($([int](($i + 1) * 10)) s)" }
    }
    if ($status -ne 'Succeeded') {
      Write-Host "  Build $runId ended with status '$status'. Its log:" -ForegroundColor Yellow
      $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
      & az acr task logs -r $Registry --run-id $runId   # straight to the console (no pipe), so no encoding crash
      $ErrorActionPreference = $prev
      throw "Build $runId failed ($status): the app was not changed."
    }
    Write-Host "  build $runId succeeded" -ForegroundColor Green
  } finally { Pop-Location }
}

# --- 4. plan + web app -------------------------------------------------------------------------------
Step "App Service plan $PlanName ($Sku, Linux)"
$null = Invoke-Az @('appservice', 'plan', 'show', '-g', $ResourceGroup, '-n', $PlanName) -AllowFail
if ($LASTEXITCODE -ne 0) { $null = Invoke-Az @('appservice', 'plan', 'create', '-g', $ResourceGroup, '-n', $PlanName, '--is-linux', '--sku', $Sku, '-l', $Location); Write-Host '  created' } else { Write-Host '  exists' }

Step "Web app $AppName"
$null = Invoke-Az @('webapp', 'show', '-g', $ResourceGroup, '-n', $AppName) -AllowFail
if ($LASTEXITCODE -ne 0) {
  $null = Invoke-Az @('webapp', 'create', '-g', $ResourceGroup, '-p', $PlanName, '-n', $AppName, '--container-image-name', $image, '--https-only', 'true')
  Write-Host '  created'
} else { Write-Host '  exists' }

$pullUser = $null; $pullPassword = $null
if ($RegistryAuth -eq 'Token') {
  Step "Registry pull with token $TokenName (pull-only, repository $ImageName only)"
  $null = Invoke-Az @('acr', 'token', 'show', '-n', $TokenName, '-r', $Registry) -AllowFail
  if ($LASTEXITCODE -ne 0) {
    $null = Invoke-Az @('acr', 'token', 'create', '-n', $TokenName, '-r', $Registry, '--repository', $ImageName, 'content/read', 'metadata/read', '--no-passwords', '-o', 'none')
    Write-Host '  token created'
  } else { Write-Host '  token exists' }
  # A fresh password on every run (the old one stops working; the app gets the new one below). Never printed.
  $pullPassword = Invoke-Az @('acr', 'token', 'credential', 'generate', '-n', $TokenName, '-r', $Registry, '--password1', '--query', 'passwords[0].value', '-o', 'tsv')
  if (-not $pullPassword) { throw 'Could not generate the token password' }
  $pullUser = $TokenName
  $pullGranted = $true
  Write-Host '  password generated (not shown)'
} else {
Step 'Registry pull with the app''s managed identity (no registry passwords)'
$principal = Invoke-Az @('webapp', 'identity', 'assign', '-g', $ResourceGroup, '-n', $AppName, '--query', 'principalId', '-o', 'tsv')
$has = Invoke-Az @('role', 'assignment', 'list', '--assignee', $principal, '--scope', $acrId, '--role', 'AcrPull', '--query', 'length(@)', '-o', 'tsv') -AllowFail
$pullGranted = ($has -eq '1')
if (-not $pullGranted) {
  $null = Invoke-Az @('role', 'assignment', 'create', '--assignee-object-id', $principal, '--assignee-principal-type', 'ServicePrincipal', '--role', 'AcrPull', '--scope', $acrId) -AllowFail
  $pullGranted = ($LASTEXITCODE -eq 0)
  if ($pullGranted) { Write-Host '  AcrPull granted (can take a minute to apply)' }
  else {
    # Contributor may not create role assignments: an Owner / User Access Administrator must run this once.
    Write-Host '  Could not grant AcrPull (your role may not assign permissions). Ask an Owner of the registry to run once:' -ForegroundColor Yellow
    Write-Host "    az role assignment create --assignee-object-id $principal --assignee-principal-type ServicePrincipal --role AcrPull --scope $acrId"
    Write-Host '  Then: az webapp restart -g <resource group> -n <app>. Or re-run with -RegistryAuth Token. Continuing with the rest of the setup.' -ForegroundColor Yellow
  }
} else { Write-Host '  AcrPull already granted' }
}

# --- 5. configuration ----------------------------------------------------------------------------------
$tmp = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("samarveer-deploy-" + [guid]::NewGuid()))
try {
  Step 'Always On, HTTPS only, TLS 1.2, FTP off, health check /api/health, container logs'
  # JSON goes through files ("@file"): PowerShell 5.1 strips quotes from JSON passed to native programs.
  $gen = Join-Path $tmp 'generic.json'
  $useIdentity = $(if ($RegistryAuth -eq 'Identity') { 'true' } else { 'false' })
  [IO.File]::WriteAllText($gen, "{`"acrUseManagedIdentityCreds`": $useIdentity, `"healthCheckPath`": `"/api/health`"}")
  $null = Invoke-Az @('webapp', 'config', 'set', '-g', $ResourceGroup, '-n', $AppName, '--always-on', 'true', '--min-tls-version', '1.2',
    '--ftps-state', 'Disabled', '--http20-enabled', 'true', '--generic-configurations', "@$gen", '-o', 'none')
  $null = Invoke-Az @('webapp', 'update', '-g', $ResourceGroup, '-n', $AppName, '--https-only', 'true', '--client-affinity-enabled', 'false', '-o', 'none')
  $null = Invoke-Az @('webapp', 'log', 'config', '-g', $ResourceGroup, '-n', $AppName, '--docker-container-logging', 'filesystem', '-o', 'none')
  $containerArgs = @('webapp', 'config', 'container', 'set', '-g', $ResourceGroup, '-n', $AppName,
    '--container-image-name', $image, '--container-registry-url', "https://$loginServer", '-o', 'none')
  if ($pullUser) { $containerArgs += @('--container-registry-user', $pullUser, '--container-registry-password', $pullPassword) }
  $null = Invoke-Az $containerArgs

  Step 'App settings from the env file (values not shown)'
  $list = foreach ($k in $settings.Keys) { [ordered]@{ name = $k; value = $settings[$k]; slotSetting = $false } }
  $settingsFile = Join-Path $tmp 'settings.json'
  [IO.File]::WriteAllText($settingsFile, (ConvertTo-Json -InputObject @($list) -Depth 3))
  $null = Invoke-Az @('webapp', 'config', 'appsettings', 'set', '-g', $ResourceGroup, '-n', $AppName, '--settings', "@$settingsFile", '-o', 'none')
  Write-Host "  $($settings.Count) settings applied"
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue   # the settings file held secrets
}

# --- 6. restart + health ---------------------------------------------------------------------------------
Step 'Restarting and waiting for /api/health (up to 6 min: first start pulls the image)'
$null = Invoke-Az @('webapp', 'restart', '-g', $ResourceGroup, '-n', $AppName)
$hostName = Invoke-Az @('webapp', 'show', '-g', $ResourceGroup, '-n', $AppName, '--query', 'defaultHostName', '-o', 'tsv')
$url = "https://$hostName"
$healthy = $false
$tries = $(if ($pullGranted) { 36 } else { 3 })
for ($i = 0; $i -lt $tries -and -not $healthy; $i++) {
  Start-Sleep 10
  try { $r = Invoke-WebRequest "$url/api/health" -UseBasicParsing -TimeoutSec 15; $healthy = ($r.StatusCode -eq 200) } catch { Write-Host "  waiting... ($([int](($i + 1) * 10)) s)" }
}
if ($healthy) { Write-Host "  healthy: $url/api/health" -ForegroundColor Green }
elseif (-not $pullGranted) { Write-Host '  not healthy: expected until the AcrPull permission above is granted (the app cannot pull its image yet).' -ForegroundColor Yellow }
else { Write-Host "  not healthy yet. Logs: az webapp log tail -g $ResourceGroup -n $AppName" -ForegroundColor Yellow }

# --- 7. custom domain (optional) ---------------------------------------------------------------------------
if ($CustomDomain) {
  Step "Custom domain $CustomDomain"
  $verify = Invoke-Az @('webapp', 'show', '-g', $ResourceGroup, '-n', $AppName, '--query', 'customDomainVerificationId', '-o', 'tsv')
  $label = $CustomDomain.Split('.')[0]
  $null = Invoke-Az @('webapp', 'config', 'hostname', 'add', '-g', $ResourceGroup, '--webapp-name', $AppName, '--hostname', $CustomDomain) -AllowFail
  if ($LASTEXITCODE -ne 0) {
    Write-Host '  Add these DNS records at your DNS provider, wait a few minutes, then run this script again with -SkipBuild -CustomDomain:' -ForegroundColor Yellow
    Write-Host "    CNAME  $label        ->  $hostName"
    Write-Host "    TXT    asuid.$label  ->  $verify"
  } else {
    Write-Host '  hostname added; creating the free managed certificate (can take a few minutes)'
    $thumb = Invoke-Az @('webapp', 'config', 'ssl', 'create', '-g', $ResourceGroup, '-n', $AppName, '--hostname', $CustomDomain, '--query', 'thumbprint', '-o', 'tsv')
    $null = Invoke-Az @('webapp', 'config', 'ssl', 'bind', '-g', $ResourceGroup, '-n', $AppName, '--certificate-thumbprint', $thumb, '--ssl-type', 'SNI', '-o', 'none')
    $url = "https://$CustomDomain"
    Write-Host "  bound: $url" -ForegroundColor Green
  }
}

Step 'Done'
Write-Host "  Panel:        $url"
Write-Host "  Health:       $url/api/health"
Write-Host "  Image:        $image"
Write-Host "  Logs:         az webapp log tail -g $ResourceGroup -n $AppName"
Write-Host "  Agent install: msiexec /i SamarveerMonitoringAgent-<ver>.msi /qn SERVER=$url ENROLLMENTKEY=<ENROLLMENT_KEY from the env file>  (then assign the PC in the panel: Devices)"
