<#
.SYNOPSIS
  Release build: publish the agent exes, sign them, build the MSI (WiX v5) from the signed exes, sign the MSI,
  verify every signature. Output: dist\agent\*.exe and dist\SamarveerMonitoringAgent-<version>.msi

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint <thumbprint>   # cert in CurrentUser\My or LocalMachine\My
  powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -PfxPath C:\certs\codesign.pfx  # prompts for the password
  powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -SkipSign                       # unsigned (dev only)
#>
param(
  [string]$CertThumbprint,
  [string]$PfxPath,
  [switch]$SkipSign,
  [string]$TimestampUrl = 'http://timestamp.digicert.com',
  # Output folder under the Monitoring folder (default dist). E.g. -DistDir dev_dist for a test build that leaves dist alone.
  [string]$DistDir = 'dist'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root $DistDir
[xml]$props = Get-Content (Join-Path $PSScriptRoot 'Directory.Build.props')
$version = $props.Project.PropertyGroup.Version
if (-not $SkipSign -and -not $CertThumbprint -and -not $PfxPath) { throw 'Pass -CertThumbprint or -PfxPath (or -SkipSign for an unsigned dev build).' }

function Find-SignTool {
  $st = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName | Select-Object -Last 1
  if (-not $st) { throw 'signtool.exe not found: install the Windows SDK (Signing Tools for Desktop Apps).' }
  $st.FullName
}

$pfxPassword = $null
if ($PfxPath) { $pfxPassword = Read-Host -AsSecureString "Password for $PfxPath" }

function Sign-Files([string[]]$Files) {
  if ($SkipSign) { return }
  $signtool = Find-SignTool
  $signArgs = @('sign', '/fd', 'SHA256', '/tr', $TimestampUrl, '/td', 'SHA256', '/d', 'Samarveer Monitoring Agent')
  if ($CertThumbprint) { $signArgs += @('/sha1', $CertThumbprint) }
  else {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pfxPassword))
    $signArgs += @('/f', $PfxPath, '/p', $plain)
  }
  & $signtool @signArgs @Files 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch '/p ' } | Write-Host
  if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE)" }
}

Write-Host "== Publishing agent $version" -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'publish.ps1') -Out (Join-Path $dist 'agent')
$exes = Get-ChildItem (Join-Path $dist 'agent') -Filter *.exe | ForEach-Object FullName

Write-Host "== Signing executables" -ForegroundColor Cyan
Sign-Files $exes

Write-Host "== Building MSI" -ForegroundColor Cyan
$wixproj = Join-Path $root 'installer\Monitoring.Installer.wixproj'
# --no-incremental: a changed AgentVersion / DistDir alone does not make MSBuild rebuild, and a reused MSI from the last
# build (still carrying the old ProductVersion) installs as a no-op "reconfigure" instead of an upgrade.
dotnet build $wixproj -c Release -nologo -v q --no-incremental "-p:AgentVersion=$version" "-p:DistDir=$(Join-Path $dist 'agent')"
if ($LASTEXITCODE) { throw 'MSI build failed' }
$msi = Join-Path $dist "SamarveerMonitoringAgent-$version.msi"
Copy-Item (Join-Path $root 'installer\bin\Release\SamarveerMonitoringAgent.msi') $msi -Force

# The MSI must carry this version, or Windows treats it as the already-installed product and replaces nothing.
$wi = New-Object -ComObject WindowsInstaller.Installer
$db = $wi.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $wi, @([string](Resolve-Path $msi).Path, [int]0))
$view = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @("SELECT Value FROM Property WHERE Property='ProductVersion'"))
$view.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $view, $null)
$rec = $view.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $view, $null)
$msiVersion = $rec.GetType().InvokeMember('StringData', 'GetProperty', $null, $rec, 1)
$view.GetType().InvokeMember('Close', 'InvokeMethod', $null, $view, $null)
foreach ($o in @($rec, $view, $db, $wi)) { if ($o) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) } }
$rec = $view = $db = $wi = $null
[GC]::Collect(); [GC]::WaitForPendingFinalizers() # free the MSI file before signing it
if ([string]$msiVersion -ne [string]$version) { throw "The MSI says ProductVersion $msiVersion, expected $version" }
Write-Host "MSI ProductVersion: $msiVersion"

Write-Host "== Signing MSI" -ForegroundColor Cyan
Sign-Files @($msi)

Write-Host "== Signatures" -ForegroundColor Cyan
foreach ($f in $exes + $msi) {
  $s = Get-AuthenticodeSignature $f
  $who = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '(unsigned)' }
  $ts = if ($s.TimeStamperCertificate) { 'timestamped' } else { 'no timestamp' }
  '{0,-34} {1,-14} {2} [{3}]' -f (Split-Path $f -Leaf), $s.Status, $who, $ts | Write-Host
}
Write-Host "`nMSI: $msi" -ForegroundColor Green
Write-Host '(With the self-signed test certificate, Status shows UnknownError/NotTrusted - expected: its root is not trusted.)'
