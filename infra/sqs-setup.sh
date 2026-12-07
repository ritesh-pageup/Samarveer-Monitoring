#!/usr/bin/env bash
# Phase 1 AWS resources: the events queue + its dead-letter queue, and the two least-privilege policies.
# Usage: AWS_REGION=ap-south-1 ./infra/sqs-setup.sh        (Phase 7 moves this into IaC)
set -euo pipefail
REGION="${AWS_REGION:-ap-south-1}"
DLQ_URL=$(aws sqs create-queue --region "$REGION" --queue-name monitoring-events-dlq \
  --attributes MessageRetentionPeriod=1209600 --query QueueUrl --output text)
DLQ_ARN=$(aws sqs get-queue-attributes --region "$REGION" --queue-url "$DLQ_URL" \
  --attribute-names QueueArn --query Attributes.QueueArn --output text)
# 4-day retention covers a long weekend of consumer downtime; 5 failed receives -> DLQ.
ATTRS="{\"MessageRetentionPeriod\":\"345600\",\"VisibilityTimeout\":\"60\",\"ReceiveMessageWaitTimeSeconds\":\"20\",\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$DLQ_ARN\\\",\\\"maxReceiveCount\\\":\\\"5\\\"}\"}"
if ! Q_URL=$(aws sqs create-queue --region "$REGION" --queue-name monitoring-events --attributes "$ATTRS" --query QueueUrl --output text 2>/dev/null); then
  # Exists with other settings (e.g. created by hand): keep it and apply ours.
  Q_URL=$(aws sqs get-queue-url --region "$REGION" --queue-name monitoring-events --query QueueUrl --output text)
  aws sqs set-queue-attributes --region "$REGION" --queue-url "$Q_URL" --attributes "$ATTRS"
fi
Q_ARN=$(aws sqs get-queue-attributes --region "$REGION" --queue-url "$Q_URL" \
  --attribute-names QueueArn --query Attributes.QueueArn --output text)
echo "SQS_QUEUE_URL=$Q_URL"
cat <<POL

IAM policy for admin-web (send only):
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"sqs:SendMessage","Resource":"$Q_ARN"}]}

IAM policy for the consumer (receive/delete only):
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["sqs:ReceiveMessage","sqs:DeleteMessage","sqs:GetQueueAttributes"],"Resource":"$Q_ARN"}]}
POL
