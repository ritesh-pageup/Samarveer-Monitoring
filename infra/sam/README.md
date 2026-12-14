# AWS resources with SAM (S3 + SQS + IAM)

`template.yaml` creates everything the system needs in AWS **except** the servers (admin-web and the consumer
run elsewhere):

| Resource | Settings |
|---|---|
| SQS `monitoring-events` | 4-day retention, 60 s visibility, long polling, encrypted, TLS only |
| SQS `monitoring-events-dlq` | receives a message after 5 failed attempts; 14-day retention |
| S3 screenshot bucket | private (public access blocked, ACLs off), encrypted, TLS only, 1-day lifecycle backstop (the consumer deletes at 24 h); **kept** if the stack is deleted |
| IAM policy + user for **admin-web** | `sqs:SendMessage`, `s3:PutObject`/`GetObject`, KVS live-view signaling on `channel/monitoring-*` |
| IAM policy + user for the **consumer** | `sqs:ReceiveMessage`/`DeleteMessage`/`GetQueueAttributes`, `s3:DeleteObject` |

KVS signaling channels (live view) are not in the template: admin-web creates one per PC on first use.

## Deploy (Windows PowerShell, from this folder)

Needs AWS CLI v2 and SAM CLI. The identity you deploy with needs CloudFormation, SQS, S3 and IAM rights.

```powershell
aws configure                     # or: aws sso login --profile <name>, then add --profile <name> below
cd infra\sam
sam validate --lint
sam deploy                        # uses samconfig.toml: stack samarveer-monitoring in ap-south-1; shows the change set, asks to confirm
```

- Pick your own bucket name: `sam deploy --parameter-overrides BucketName=<globally-unique-name>`. Otherwise
  it's `samarveer-monitoring-screenshots-<account>-<region>`.
- If a queue named `monitoring-events` already exists in that account and region (e.g. from
  `infra\sqs-setup.ps1`), the deploy fails. Delete that queue first, or deploy with `QueueName=<other>`.

## After the deploy

1. **Outputs:**
   `aws cloudformation describe-stacks --stack-name samarveer-monitoring --query "Stacks[0].Outputs" --output table`
   - `SqsQueueUrl` → `SQS_QUEUE_URL`
   - `S3Bucket` → `S3_BUCKET`
   - `Region` → `AWS_REGION` and `KVS_REGION`
   - `KvsChannelPrefix` → `KVS_CHANNEL_PREFIX`

   Admin-web and the consumer both need these.
2. **Access keys:** IAM console → Users → `samarveer-monitoring-admin-web` → Security credentials → Create access key
   ("Application running outside AWS").
   - Put it in admin-web's env only: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
   - Do the same with `samarveer-monitoring-consumer` for the consumer.
   - Keep each key on its own server only. Rotate them every 90 days or so. Never commit them.
3. **Check:**
   `aws s3api get-bucket-lifecycle-configuration --bucket <S3Bucket>` shows the `expire-screenshots` rule.

4. **Test the panel's key** (from `server-core`). It never prints secrets:
   ```powershell
   node --env-file=../admin-web/.env.production.local scripts/check-config.mjs admin-web
   node --env-file=../admin-web/.env.production.local scripts/aws-preflight.mjs
   ```
   - The first command runs the same configuration check as the server at start-up.
   - The second checks SQS send, a presigned S3 upload and view, that DeleteObject is denied, the KVS
     permission and the clock. It leaves one test object and one `{"preflight":true}` message behind, and prints
     both. The panel's key may not delete them; remove them with your deploy profile.
   - For the consumer: `check-config.mjs consumer` with `--env-file=../consumer/.env.production.local`.

## Update / remove

- **Change settings:** edit `template.yaml` and run `sam deploy` again. You get a change set to review first.
- **Remove:** `sam delete`. The bucket stays (`DeletionPolicy: Retain`); empty it and delete it by hand if wanted.
