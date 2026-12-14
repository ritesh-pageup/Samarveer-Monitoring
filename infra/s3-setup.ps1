<#
.SYNOPSIS
  Phase 2: creates the private screenshot bucket (Windows PowerShell version of s3-setup.sh).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File infra\s3-setup.ps1 -Bucket samarveer-monitoring-screenshots
  powershell -ExecutionPolicy Bypass -File infra\s3-setup.ps1 -Bucket samarveer-monitoring-screenshots -Region ap-south-1 -Profile myprofile

.NOTES
  Needs the AWS CLI v2 and credentials allowed to create buckets (run "aws configure" first).
  Safe to run again: an existing bucket you own is reused and its settings re-applied.
  Retention is enforced by the consumer's purge job (hard 24 h). The lifecycle rule is only a backstop
  for orphaned objects: S3 lifecycle is day-granular, so it removes them within ~48 h.
#>
param(
  [Parameter(Mandatory = $true)][string]$Bucket,
  [string]$Region = 'ap-south-1',
  [string]$Profile,
  [string]$EndpointUrl   # LocalStack testing only, e.g. http://localhost:54566
)
$ErrorActionPreference = 'Stop'

$common = @('--region', $Region)
if ($Profile) { $common += @('--profile', $Profile) }
if ($EndpointUrl) { $common += @('--endpoint-url', $EndpointUrl) }

function Invoke-Aws([string[]]$Arguments, [switch]$AllowFail) {
  # PowerShell 5.1 turns native stderr into a terminating error under 'Stop'; judge by exit code instead.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & aws @Arguments @common 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0 -and -not $AllowFail) { throw "aws $($Arguments[0..1] -join ' ') failed:`n$out" }
  return $out
}

# PowerShell 5.1 strips quotes from JSON passed to native programs, so JSON goes through temp files.
$tmp = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("s3setup-" + [guid]::NewGuid()))
function JsonFile([string]$Name, [string]$Json) {
  $path = Join-Path $tmp $Name
  [IO.File]::WriteAllText($path, $Json)   # UTF-8 without BOM: the AWS CLI rejects a BOM
  return "file://$path"
}

try {
  Write-Host "Checking bucket $Bucket in $Region ..."
  $null = Invoke-Aws @('s3api', 'head-bucket', '--bucket', $Bucket) -AllowFail
  if ($LASTEXITCODE -eq 0) {
    Write-Host "  Bucket already exists and is yours - re-applying settings."
  } else {
    $create = @('s3api', 'create-bucket', '--bucket', $Bucket)
    # us-east-1 must NOT be given a LocationConstraint; every other region must.
    if ($Region -ne 'us-east-1') { $create += @('--create-bucket-configuration', "LocationConstraint=$Region") }
    $null = Invoke-Aws $create
    Write-Host "  Created."
  }

  Write-Host "Blocking all public access ..."
  $null = Invoke-Aws @('s3api', 'put-public-access-block', '--bucket', $Bucket, '--public-access-block-configuration',
    (JsonFile 'pab.json' '{"BlockPublicAcls":true,"IgnorePublicAcls":true,"BlockPublicPolicy":true,"RestrictPublicBuckets":true}'))

  Write-Host "Disabling ACLs (bucket owner enforced) ..."
  $null = Invoke-Aws @('s3api', 'put-bucket-ownership-controls', '--bucket', $Bucket, '--ownership-controls',
    (JsonFile 'own.json' '{"Rules":[{"ObjectOwnership":"BucketOwnerEnforced"}]}'))

  Write-Host "Enabling default encryption (SSE-S3) ..."
  $null = Invoke-Aws @('s3api', 'put-bucket-encryption', '--bucket', $Bucket, '--server-side-encryption-configuration',
    (JsonFile 'enc.json' '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'))

  Write-Host "Adding 1-day lifecycle backstop ..."
  $null = Invoke-Aws @('s3api', 'put-bucket-lifecycle-configuration', '--bucket', $Bucket, '--lifecycle-configuration',
    (JsonFile 'life.json' '{"Rules":[{"ID":"expire-screenshots","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":1},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'))

  Write-Host ""
  Write-Host "Done. Put this in admin-web\.env.local and consumer\.env:" -ForegroundColor Green
  Write-Host "  S3_BUCKET=$Bucket"
  Write-Host ""
  Write-Host "Add to the IAM policy of the identity admin-web runs as (presigns agent uploads and panel views):"
  Write-Host "  {`"Effect`":`"Allow`",`"Action`":[`"s3:PutObject`",`"s3:GetObject`"],`"Resource`":`"arn:aws:s3:::$Bucket/*`"}"
  Write-Host "Add to the IAM policy of the identity the consumer runs as (24 h purge):"
  Write-Host "  {`"Effect`":`"Allow`",`"Action`":`"s3:DeleteObject`",`"Resource`":`"arn:aws:s3:::$Bucket/*`"}"
}
finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
