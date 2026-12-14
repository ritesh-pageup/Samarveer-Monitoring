# Rename: PageUp Monitoring → Samarveer Monitoring

The code now uses "Samarveer" everywhere. The cloud resources and the installed PCs still use the old names. Below
are the steps that move them, in order. Every step keeps the PCs reporting: the old panel address stays up until
every PC has moved to the new one.

| | Old | New |
|---|---|---|
| Panel URL | `https://pageup-monitoring.azurewebsites.net` | `https://samarveer-monitoring.azurewebsites.net` |
| Azure plan / image / pull token | `pageup-monitoring-plan` / `pageup-monitoring-web` / `pageup-monitoring-pull` | `samarveer-monitoring-plan` / `samarveer-monitoring-web` / `samarveer-monitoring-pull` |
| AWS stack | `pageup-monitoring` | `samarveer-monitoring` |
| Events queue | `monitoring-events` | `samarveer-monitoring-events` |
| Screenshot bucket | `pageup-monitoring-screenshots-<account>-ap-south-1` | `samarveer-monitoring-screenshots-<account>-ap-south-1` |
| IAM users | `pageup-monitoring-admin-web`, `-consumer` | `samarveer-monitoring-admin-web`, `-consumer` |
| Agent service / folders | `PageUpMonitoringAgent`, `C:\Program Files\PageUp\Monitoring`, `C:\ProgramData\PageUp\Monitoring` | `SamarveerMonitoringAgent`, `C:\Program Files\Samarveer\Monitoring`, `C:\ProgramData\Samarveer\Monitoring` |
| Agent MSI | `PageUpMonitoringAgent-0.4.x.msi` | `SamarveerMonitoringAgent-0.5.0.msi` (same UpgradeCode: a normal upgrade) |

Nothing changes in the database: devices, employees and history stay as they are.

---

## 1. AWS: the new queue, bucket and IAM users

```powershell
cd Monitoring\infra\sam
sam deploy          # samconfig.toml: NEW stack samarveer-monitoring (the old stack pageup-monitoring is not touched)
aws iam create-access-key --user-name samarveer-monitoring-admin-web
aws iam create-access-key --user-name samarveer-monitoring-consumer      # only if you run the separate consumer
```

In `admin-web\.env.production.local` (and `consumer\.env.production.local` if used) set:
`SQS_QUEUE_URL` = the stack output queue URL (`.../samarveer-monitoring-events`), `S3_BUCKET` = the new bucket,
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` = the new admin-web key.

## 2. Old panel: switch it to the new AWS resources and stop its background worker

The old app keeps answering the PCs that are not upgraded yet. It must write to the new queue, and only the new
app may run the worker. Run this in PowerShell from `Monitoring` (it reads the values from the env file):

```powershell
$envFile = 'admin-web\.env.production.local'
$want = 'SQS_QUEUE_URL', 'S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'
$list = @(@{ name = 'RUN_WORKER'; value = 'false'; slotSetting = $false })
foreach ($l in Get-Content $envFile) { $k, $v = $l -split '=', 2; if ($want -contains $k.Trim()) { $list += @{ name = $k.Trim(); value = $v.Trim(); slotSetting = $false } } }
$tmp = New-TemporaryFile; [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $list))
az webapp config appsettings set -g samarveer-auto-parts -n pageup-monitoring --settings "@$tmp" -o none
Remove-Item $tmp
```

Until step 4 no worker runs: events wait safely in the queue (up to 4 days), and PCs are not marked offline yet.

## 3. Old queue: check that it is empty

```powershell
aws sqs get-queue-attributes --region ap-south-1 --queue-url https://sqs.ap-south-1.amazonaws.com/<account>/monitoring-events `
  --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible
```

Both should be `0` (the old worker drained it every few seconds). If not, wait a minute and check again; if it stays
above 0, drain it once with the consumer: `consumer\.env.production.local` with the **old** queue URL and the
**old** consumer key, `npm start` in `consumer`, stop it when the queue is empty.

## 4. New panel: create and deploy it

```powershell
cd Monitoring
powershell -ExecutionPolicy Bypass -File deploy\azure-appservice.ps1 -ResourceGroup samarveer-auto-parts -AppName samarveer-monitoring -Registry sapbackend -RegistryAuth Token
```

It creates the plan `samarveer-monitoring-plan` (B1), the image `samarveer-monitoring-web`, the pull token
`samarveer-monitoring-pull` and the app, with the settings of step 1. Its worker starts and drains the queue.

**Allow the new app's outbound IP addresses** wherever the old ones are allowed: the Samarveer database
firewall / security group, and the Samarveer HRMS API if it filters by IP. A new plan has new addresses:

```powershell
az webapp show -g samarveer-auto-parts -n samarveer-monitoring --query outboundIpAddresses -o tsv
```

Check: `https://samarveer-monitoring.azurewebsites.net/api/health` returns 200; sign in; open a PC; request a
screenshot; try live view.

Screenshots taken in the 24 h before step 2 are in the old bucket and won't open any more; new ones are fine.

## 5. The PCs: agent 0.5.0

Build the **signed** MSI (the same certificate as before):

```powershell
powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint <thumbprint>
```

Copy `dist\SamarveerMonitoringAgent-0.5.0.msi` and `deploy\install-agent.cmd` (set `ENROLLMENTKEY` in it; `SERVER`
is already the new URL) to each PC and run `install-agent.cmd`. On a PC with the old agent it:

1. removes the old product (`PageUpMonitoringAgent` service, `C:\Program Files\PageUp`), keeping its data;
2. moves `C:\ProgramData\PageUp\Monitoring` to `C:\ProgramData\Samarveer\Monitoring` (config, unsent events,
   spooled screenshots) and re-encrypts the saved token and key;
3. registers with the new panel URL. The device, its employee and its history are kept: a PC is identified by its
   Windows MachineGuid.

Intune / msiexec: `msiexec /i SamarveerMonitoringAgent-0.5.0.msi /qn SERVER=https://samarveer-monitoring.azurewebsites.net`.

Check in the new panel: Devices shows each PC with agent **v0.5.0**, online.

## 6. Clean up (once every PC shows v0.5.0)

```powershell
az webapp delete -g samarveer-auto-parts -n pageup-monitoring
az appservice plan delete -g samarveer-auto-parts -n pageup-monitoring-plan --yes
az acr repository delete -n sapbackend --repository pageup-monitoring-web --yes
az acr token delete -n pageup-monitoring-pull -r sapbackend --yes

# Old AWS stack: delete the old IAM users' access keys first (CloudFormation cannot delete a user that has keys)
aws iam list-access-keys --user-name pageup-monitoring-admin-web      # then: aws iam delete-access-key --user-name ... --access-key-id ...
aws iam list-access-keys --user-name pageup-monitoring-consumer
sam delete --stack-name pageup-monitoring --region ap-south-1
# The old bucket is kept by the stack (Retain); it empties itself within ~2 days (lifecycle), then:
aws s3 rb s3://pageup-monitoring-screenshots-<account>-ap-south-1
```

Optional: a custom domain (e.g. `monitor.<your domain>`) hides the azurewebsites.net name for good:
`deploy\azure-appservice.ps1 ... -AppName samarveer-monitoring -SkipBuild -CustomDomain monitor.<your domain>`.

## Done (2026-12-09)

All steps were carried out: every PC runs 0.5.0 or was uninstalled, and the old Azure app, plan, image repository,
pull token, AWS stack, IAM users, queues and screenshot bucket are deleted. Agent 0.5.1 removed the one-time
upgrade code for 0.4.x ("PageUp") agents, so a 0.4.x PC can no longer be upgraded in place: uninstall it (or
remove `C:\Program Files\PageUp` and the `PageUpMonitoringAgent` service by hand) and install the current MSI.
The PC name `PAGEUPPC` and the Windows user `RAAJ\PageUp-PC` in the notes are real machine names.
