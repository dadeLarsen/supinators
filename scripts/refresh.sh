#!/usr/bin/env bash
# Invoke the deployed Statcast ingest Lambda and print its result.
#
# Usage:
#   ./scripts/refresh.sh
#   STACK_NAME=my-stack ./scripts/refresh.sh
#   REFRESH_FUNCTION_NAME=my-refresh-fn ./scripts/refresh.sh
set -euo pipefail

STACK_NAME="${STACK_NAME:-supinators}"
FUNCTION_NAME="${REFRESH_FUNCTION_NAME:-}"

if [[ -z "$FUNCTION_NAME" ]]; then
  FUNCTION_NAME="$(aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='RefreshFunctionName'].OutputValue" \
    --output text)"
fi

if [[ -z "$FUNCTION_NAME" || "$FUNCTION_NAME" == "None" ]]; then
  echo "Could not find RefreshFunctionName for stack ${STACK_NAME}." >&2
  exit 1
fi

response="$(mktemp)"
trap 'rm -f "$response"' EXIT

printf 'Invoking %s...\n' "$FUNCTION_NAME"
aws lambda invoke --function-name "$FUNCTION_NAME" "$response" >/dev/null
cat "$response"
printf '\n'

if grep -q '"FunctionError"' "$response"; then
  exit 1
fi
