#!/usr/bin/env bash
set -euo pipefail

BUCKET="internship-playbook.com"
DOMAIN="internship-playbook.com"
REGION="us-east-1"
DIST="dist"
PROFILE="internship-playbook-account"
# Set to the profile that owns the Route 53 hosted zone (may differ from PROFILE)
ROUTE53_PROFILE="internship-playbook-account"

# Require jq
if ! command -v jq &>/dev/null; then
  echo "Error: jq is required. Install with: brew install jq"; exit 1
fi

# --- Build ---
echo "Building site..."
node build.js

# --- S3 ---
echo "Ensuring S3 bucket exists..."
if ! aws s3api head-bucket --bucket "$BUCKET" --profile "$PROFILE" 2>/dev/null; then
  aws s3api create-bucket \
    --bucket "$BUCKET" \
    --region "$REGION" \
    --profile "$PROFILE"
  echo "Created bucket: $BUCKET"
else
  echo "Bucket already exists: $BUCKET"
fi

echo "Configuring bucket for static website hosting..."
aws s3api delete-public-access-block \
  --bucket "$BUCKET" \
  --region "$REGION" \
  --profile "$PROFILE"

aws s3api put-bucket-policy \
  --bucket "$BUCKET" \
  --region "$REGION" \
  --profile "$PROFILE" \
  --policy "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [{
      \"Sid\": \"PublicRead\",
      \"Effect\": \"Allow\",
      \"Principal\": \"*\",
      \"Action\": \"s3:GetObject\",
      \"Resource\": \"arn:aws:s3:::$BUCKET/*\"
    }]
  }"

aws s3api put-bucket-website \
  --bucket "$BUCKET" \
  --region "$REGION" \
  --profile "$PROFILE" \
  --website-configuration '{
    "IndexDocument": {"Suffix": "index.html"},
    "ErrorDocument": {"Key": "404.html"}
  }'

echo "Uploading to s3://$BUCKET ..."
aws s3 sync "$DIST/" "s3://$BUCKET/" \
  --region "$REGION" \
  --profile "$PROFILE" \
  --delete \
  --cache-control "public, max-age=3600" \
  --exclude "*.html"

aws s3 sync "$DIST/" "s3://$BUCKET/" \
  --region "$REGION" \
  --profile "$PROFILE" \
  --cache-control "no-cache" \
  --exclude "*" \
  --include "*.html"

# --- ACM Certificate ---
echo "Checking ACM certificate..."
CERT_ARN=$(aws acm list-certificates \
  --region us-east-1 \
  --profile "$PROFILE" \
  --query "CertificateSummaryList[?DomainName=='$DOMAIN'].CertificateArn | [0]" \
  --output text)

if [ "$CERT_ARN" = "None" ] || [ -z "$CERT_ARN" ]; then
  echo "Requesting ACM certificate for $DOMAIN..."
  CERT_ARN=$(aws acm request-certificate \
    --domain-name "$DOMAIN" \
    --subject-alternative-names "www.$DOMAIN" \
    --validation-method DNS \
    --region us-east-1 \
    --profile "$PROFILE" \
    --query "CertificateArn" \
    --output text)
  echo "Certificate requested: $CERT_ARN"

  echo "Waiting for DNS validation records to be ready..."
  sleep 15

  CERT_DETAILS=$(aws acm describe-certificate \
    --certificate-arn "$CERT_ARN" \
    --region us-east-1 \
    --profile "$PROFILE" \
    --query "Certificate.DomainValidationOptions" \
    --output json)

  HOSTED_ZONE_ID=$(aws route53 list-hosted-zones \
    --profile "$ROUTE53_PROFILE" \
    --query "HostedZones[?Name=='$DOMAIN.'].Id | [0]" \
    --output text | sed 's|/hostedzone/||')

  echo "Adding DNS validation CNAMEs to Route 53 (zone: $HOSTED_ZONE_ID)..."
  CHANGES=$(echo "$CERT_DETAILS" | jq '[.[] | select(.ResourceRecord != null) | {
    Action: "UPSERT",
    ResourceRecordSet: {
      Name: .ResourceRecord.Name,
      Type: "CNAME",
      TTL: 300,
      ResourceRecords: [{ Value: .ResourceRecord.Value }]
    }
  }] | { Changes: . }')
  aws route53 change-resource-record-sets \
    --profile "$ROUTE53_PROFILE" \
    --hosted-zone-id "$HOSTED_ZONE_ID" \
    --change-batch "$CHANGES"

  echo "Waiting for certificate validation (may take a few minutes)..."
  aws acm wait certificate-validated \
    --certificate-arn "$CERT_ARN" \
    --region us-east-1 \
    --profile "$PROFILE"
  echo "Certificate validated!"
else
  echo "Certificate already exists: $CERT_ARN"
fi

# --- CloudFront ---
echo "Checking CloudFront distribution..."
CF_ID=$(aws cloudfront list-distributions \
  --profile "$PROFILE" \
  --query "DistributionList.Items[?Aliases.Items[?contains(@, '$DOMAIN')]].Id | [0]" \
  --output text)
CF_DOMAIN=$(aws cloudfront list-distributions \
  --profile "$PROFILE" \
  --query "DistributionList.Items[?Aliases.Items[?contains(@, '$DOMAIN')]].DomainName | [0]" \
  --output text)

if [ "$CF_ID" = "None" ] || [ -z "$CF_ID" ]; then
  echo "Creating CloudFront distribution..."
  CF_CONFIG=$(cat <<EOF
{
  "CallerReference": "$DOMAIN-$(date +%s)",
  "Aliases": {"Quantity": 1, "Items": ["$DOMAIN"]},
  "DefaultRootObject": "index.html",
  "Origins": {
    "Quantity": 1,
    "Items": [{
      "Id": "S3Website",
      "DomainName": "$BUCKET.s3-website-$REGION.amazonaws.com",
      "CustomOriginConfig": {
        "HTTPPort": 80,
        "HTTPSPort": 443,
        "OriginProtocolPolicy": "http-only"
      }
    }]
  },
  "DefaultCacheBehavior": {
    "TargetOriginId": "S3Website",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": {
      "Quantity": 2,
      "Items": ["GET", "HEAD"],
      "CachedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"]}
    },
    "ForwardedValues": {
      "QueryString": false,
      "Cookies": {"Forward": "none"},
      "Headers": {"Quantity": 0},
      "QueryStringCacheKeys": {"Quantity": 0}
    },
    "MinTTL": 0,
    "DefaultTTL": 86400,
    "MaxTTL": 31536000,
    "Compress": true,
    "TrustedKeyGroups": {"Enabled": false, "Quantity": 0},
    "LambdaFunctionAssociations": {"Quantity": 0},
    "FunctionAssociations": {"Quantity": 0}
  },
  "CustomErrorResponses": {
    "Quantity": 1,
    "Items": [{
      "ErrorCode": 404,
      "ResponsePagePath": "/404.html",
      "ResponseCode": "404",
      "ErrorCachingMinTTL": 0
    }]
  },
  "ViewerCertificate": {
    "ACMCertificateArn": "$CERT_ARN",
    "SSLSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2021"
  },
  "Enabled": true,
  "Comment": "$DOMAIN",
  "PriceClass": "PriceClass_100",
  "HttpVersion": "http2"
}
EOF
)
  CF_RESULT=$(aws cloudfront create-distribution \
    --profile "$PROFILE" \
    --distribution-config "$CF_CONFIG")
  CF_DOMAIN=$(echo "$CF_RESULT" | jq -r '.Distribution.DomainName')
  CF_ID=$(echo "$CF_RESULT" | jq -r '.Distribution.Id')
  echo "Created CloudFront distribution: $CF_DOMAIN (ID: $CF_ID)"
else
  echo "CloudFront distribution already exists: $CF_DOMAIN (ID: $CF_ID)"
fi

# --- Route 53: point domain at CloudFront ---
echo "Updating Route 53 A record to point to CloudFront..."
HOSTED_ZONE_ID=$(aws route53 list-hosted-zones \
  --profile "$ROUTE53_PROFILE" \
  --query "HostedZones[?Name=='$DOMAIN.'].Id | [0]" \
  --output text | sed 's|/hostedzone/||')

aws route53 change-resource-record-sets \
  --profile "$ROUTE53_PROFILE" \
  --hosted-zone-id "$HOSTED_ZONE_ID" \
  --change-batch "{
    \"Changes\": [{
      \"Action\": \"UPSERT\",
      \"ResourceRecordSet\": {
        \"Name\": \"$DOMAIN\",
        \"Type\": \"A\",
        \"AliasTarget\": {
          \"HostedZoneId\": \"Z2FDTNDATAQYW2\",
          \"DNSName\": \"$CF_DOMAIN\",
          \"EvaluateTargetHealth\": false
        }
      }
    }]
  }"

echo ""
echo "✅ Done!"
echo "   Site:        https://$DOMAIN"
echo "   CloudFront:  https://$CF_DOMAIN"
echo "   Note: CloudFront may take 5-15 min to fully deploy on first run."
