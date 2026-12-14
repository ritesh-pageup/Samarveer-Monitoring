#!/usr/bin/env bash
# Phase 2: private screenshot bucket. Usage: AWS_REGION=ap-south-1 BUCKET=samarveer-monitoring-screenshots ./infra/s3-setup.sh
# Retention is enforced by the consumer's purge job (hard 24 h). The lifecycle rule below is only a backstop
# for orphans (uploaded but never recorded): S3 lifecycle is day-granular, so it removes them within ~48 h.
set -euo pipefail
REGION="${AWS_REGION:-ap-south-1}"
BUCKET="${BUCKET:?set BUCKET}"
aws s3api create-bucket --region "$REGION" --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION"
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket "$BUCKET" --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration \
  '{"Rules":[{"ID":"expire-screenshots","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":1},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
cat <<POL
S3_BUCKET=$BUCKET

Add to the admin-web IAM policy (presigns agent PUTs and panel GETs):
{"Effect":"Allow","Action":["s3:PutObject","s3:GetObject"],"Resource":"arn:aws:s3:::$BUCKET/*"}

Add to the consumer IAM policy (24 h purge):
{"Effect":"Allow","Action":"s3:DeleteObject","Resource":"arn:aws:s3:::$BUCKET/*"}
POL
