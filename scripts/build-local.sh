#!/usr/bin/env bash
# Build the SAM app and embed the sample CSV in the Lambda artifact so
# `sam local start-api` can run without AWS credentials or an S3 bucket.
#
# Usage:
#   ./scripts/build-local.sh
#   ./scripts/build-local.sh --use-container
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CSV="$ROOT/sample-data/four-seam-2026.csv"
ARTIFACTS="$ROOT/.aws-sam/build/OutliersFunction"

if ! command -v sam >/dev/null 2>&1; then
  cat >&2 <<'EOF'
The AWS SAM CLI is required but `sam` was not found on PATH.
Install it from https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html
EOF
  exit 1
fi

if [[ ! -f "$CSV" ]]; then
  echo "Sample CSV not found: $CSV" >&2
  exit 1
fi

cd "$ROOT"
sam build "$@"

cp "$CSV" "$ARTIFACTS/four-seam-2026.csv"
printf 'Embedded %s in the local Lambda artifact.\n' "$CSV"

# SAM bind-mounts the artifact into the runtime container. On SELinux hosts
# (Fedora, RHEL) the container can otherwise get EACCES, which shows up as a
# panic in the Lambda RIE or a 502 from `sam local start-api`.
if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce 2>/dev/null)" != 'Disabled' ]]; then
  chcon -R -t container_file_t -l s0 "$ROOT/.aws-sam" 2>/dev/null || {
    echo "Warning: could not relabel .aws-sam for SELinux." >&2
    echo "If sam local fails with permission errors, run:" >&2
    echo "  chcon -R -t container_file_t -l s0 .aws-sam" >&2
  }
fi
