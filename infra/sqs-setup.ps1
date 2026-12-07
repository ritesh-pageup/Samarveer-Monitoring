<#
.SYNOPSIS
  Phase 1: creates the events queue and its dead-letter queue (Windows PowerShell version of sqs-setup.sh).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File infra\sqs-setup.ps1
  powershell -ExecutionPolicy Bypass -File infra\sqs-setup.ps1 -Region ap-south-1 -Profile myprofile

.NOTES
  Needs the AWS CLI v2 and credentials allowed to create SQS queues (run "aws configure" first).
  Safe to run again: create-queue returns the existing queue when the attributes match.
#>
param(
  [string]$Region = 'ap-south-1',
  [string]$QueueName = 'monitoring-events',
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
  try { $out = & aws @Arguments @common '--output' 'text' 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0 -and -not $AllowFail) { throw "aws $($Arguments[0..1] -join ' ') failed:`n$out" }
  return ($out | Out-String).Trim()
}

$tmp = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("sqssetup-" + [guid]::NewGuid()))
try {
  Write-Host "Creating dead-letter queue $QueueName-dlq ..."
  $dlqUrl = Invoke-Aws @('sqs', 'create-queue', '--queue-name', "$QueueName-dlq",
    '--attributes', 'MessageRetentionPeriod=1209600', '--query', 'QueueUrl')
  $dlqArn = Invoke-Aws @('sqs', 'get-queue-attributes', '--queue-url', $dlqUrl,
    '--attribute-names', 'QueueArn', '--query', 'Attributes.QueueArn')

  # 4-day retention covers a long weekend of consumer downtime; 5 failed receives -> DLQ.
  # JSON goes through a file: PowerShell 5.1 strips the quotes when passing it to aws.exe.
  $redrive = @{ deadLetterTargetArn = $dlqArn; maxReceiveCount = '5' } | ConvertTo-Json -Compress
  $attrs = @{
    MessageRetentionPeriod        = '345600'
    VisibilityTimeout             = '60'
    ReceiveMessageWaitTimeSeconds = '20'
    RedrivePolicy                 = $redrive
  } | ConvertTo-Json -Compress
  $attrsFile = Join-Path $tmp 'attrs.json'
  [IO.File]::WriteAllText($attrsFile, $attrs)

  Write-Host "Creating queue $QueueName ..."
  $qUrl = Invoke-Aws @('sqs', 'create-queue', '--queue-name', $QueueName, '--attributes', "file://$attrsFile", '--query', 'QueueUrl') -AllowFail
  if ($LASTEXITCODE -ne 0) {
    if ($qUrl -notmatch 'QueueAlreadyExists') { throw "aws sqs create-queue failed:`n$qUrl" }
    # Exists with other settings (e.g. created by hand): keep it and apply ours.
    Write-Host "  Queue exists with different settings - updating them."
    $qUrl = Invoke-Aws @('sqs', 'get-queue-url', '--queue-name', $QueueName, '--query', 'QueueUrl')
    $null = Invoke-Aws @('sqs', 'set-queue-attributes', '--queue-url', $qUrl, '--attributes', "file://$attrsFile")
  }
  $qArn = Invoke-Aws @('sqs', 'get-queue-attributes', '--queue-url', $qUrl, '--attribute-names', 'QueueArn', '--query', 'Attributes.QueueArn')

  Write-Host ""
  Write-Host "Done. Put this in admin-web\.env.local and consumer\.env:" -ForegroundColor Green
  Write-Host "  SQS_QUEUE_URL=$qUrl"
  Write-Host ""
  Write-Host "IAM policy for admin-web (send only):"
  Write-Host "  {`"Version`":`"2012-10-17`",`"Statement`":[{`"Effect`":`"Allow`",`"Action`":`"sqs:SendMessage`",`"Resource`":`"$qArn`"}]}"
  Write-Host "IAM policy for the consumer (receive/delete only):"
  Write-Host "  {`"Version`":`"2012-10-17`",`"Statement`":[{`"Effect`":`"Allow`",`"Action`":[`"sqs:ReceiveMessage`",`"sqs:DeleteMessage`",`"sqs:GetQueueAttributes`"],`"Resource`":`"$qArn`"}]}"
}
finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
