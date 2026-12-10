#!/usr/bin/env bash
# Build the SAM app, deploy the stack, upload the current Statcast CSV, then
# build the frontend and publish it to S3 behind CloudFront.
#
# Usage:
#   ./scripts/deploy.sh [extra sam deploy args...]
#   STACK_NAME=my-stack ./scripts/deploy.sh
#   SKIP_FRONTEND=1 ./scripts/deploy.sh   # API/CSV only
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

STACK_NAME="${STACK_NAME:-supinators}"
CSV_PATH="${STATCAST_CSV:-sample-data/four-seam-2026.csv}"

if [[ ! -f "$CSV_PATH" ]]; then
  echo "CSV not found: $CSV_PATH" >&2
  exit 1
fi

sam build
sam deploy --stack-name "$STACK_NAME" "$@"

stack_output() {
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}

BUCKET="$(stack_output DataBucketName)"
KEY="$(stack_output StatcastKey)"
API_URL="$(stack_output ApiBaseUrl)"
FRONTEND_BUCKET="$(stack_output FrontendBucketName)"
DISTRIBUTION_ID="$(stack_output FrontendDistributionId)"
FRONTEND_URL="$(stack_output FrontendUrl)"

# Uploading the CSV overwrites the S3 object; the Lambda re-reads it on every
# request, so the new pitches are visible without a redeploy.
aws s3 cp "$CSV_PATH" "s3://${BUCKET}/${KEY}"

# Pull fresh Savant data immediately after the first deploy (the scheduled
# refresh also runs on its own). A failure keeps the uploaded CSV in place.
if [[ "${SKIP_REFRESH:-0}" != "1" ]]; then
  REFRESH_FUNCTION="$(stack_output RefreshFunctionName)"
  refresh_response="$(mktemp)"
  printf 'Requesting fresh Statcast data from %s...\n' "$REFRESH_FUNCTION"
  if aws lambda invoke --function-name "$REFRESH_FUNCTION" "$refresh_response" >/dev/null \
    && ! grep -q '"FunctionError"' "$refresh_response"; then
    cat "$refresh_response"
    printf '\n'
  else
    cat "$refresh_response" >&2 2>/dev/null || true
    printf 'Warning: Statcast refresh failed; kept the uploaded CSV.\n' >&2
  fi
  rm -f "$refresh_response"
fi

if [[ "${SKIP_FRONTEND:-0}" != "1" ]]; then
  # Vite bakes VITE_API_BASE_URL into the static bundle at build time, so the
  # frontend has to be built after the stack exists and the API URL is known.
  (
    cd frontend
    VITE_API_BASE_URL="$API_URL" npm run build
  )

  aws s3 sync frontend/dist "s3://${FRONTEND_BUCKET}/" --delete
  aws cloudfront create-invalidation \
    --distribution-id "$DISTRIBUTION_ID" \
    --paths '/*' >/dev/null
fi

printf '\nDeployed %s\n' "$STACK_NAME"
printf '  API:      %s\n' "$API_URL"
printf '  CSV:      s3://%s/%s\n' "$BUCKET" "$KEY"
if [[ "${SKIP_FRONTEND:-0}" != "1" ]]; then
  printf '  Frontend: %s\n' "$FRONTEND_URL"
  printf '  CloudFront invalidation requested; the new build may take a minute to appear.\n'
fi
