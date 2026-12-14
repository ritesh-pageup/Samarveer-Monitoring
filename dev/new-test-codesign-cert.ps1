<#
.SYNOPSIS
  DEV/TEST ONLY: creates a self-signed code-signing certificate in your user store (Cert:\CurrentUser\My)
  and prints its thumbprint for agent\build-release.ps1 -CertThumbprint. No admin needed; nothing is added
  to the trusted roots, so Windows will show the signature as "not trusted" - fine for testing the pipeline.
  Production: use a real OV/EV code-signing certificate or Azure Trusted Signing.
#>
$ErrorActionPreference = 'Stop'
$subject = 'CN=Samarveer Monitoring (TEST SIGNING - not for production)'
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject -and $_.NotAfter -gt (Get-Date).AddDays(30) } | Select-Object -First 1
if (-not $cert) {
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -CertStoreLocation Cert:\CurrentUser\My `
    -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(2)
  Write-Host "Created test code-signing certificate."
} else { Write-Host "Using existing test code-signing certificate." }
Write-Host "Thumbprint: $($cert.Thumbprint)"
Write-Host "Use: powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint $($cert.Thumbprint)"
