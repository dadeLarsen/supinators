#!/usr/bin/env bash
# Bundle a TypeScript Lambda entrypoint into a self-contained CommonJS handler.
#
# Called by the SAM makefile build (see backend/Makefile), which provides
# ARTIFACTS_DIR. Use LAMBDA_ENTRY / LAMBDA_OUTFILE to build a second function.
# Can also be run by hand:
#   ARTIFACTS_DIR=dist ./scripts/build-lambda.sh
set -euo pipefail

artifacts="${ARTIFACTS_DIR:?ARTIFACTS_DIR must be set}"
entry="${LAMBDA_ENTRY:-src/handler.ts}"
outfile="${LAMBDA_OUTFILE:-handler.js}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

# Prefer an existing install; otherwise install into a throwaway prefix so a
# container build never writes root-owned node_modules into the checkout.
esbuild_bin="$root/node_modules/.bin/esbuild"
if [[ ! -x "$esbuild_bin" ]]; then
  deps="$(mktemp -d)"
  trap 'rm -rf "$deps"' EXIT
  cp package.json package-lock.json "$deps"/
  npm ci --prefix "$deps" --no-audit --no-fund
  esbuild_bin="$deps/node_modules/.bin/esbuild"
  # SAM's Node build image sets NODE_PATH to the Lambda runtime's bundled SDK,
  # which can win over a sibling node_modules that does not exist. Put our
  # freshly installed tree first so the bundle uses the pinned SDK version.
  export NODE_PATH="$deps/node_modules${NODE_PATH:+:$NODE_PATH}"
fi

mkdir -p "$artifacts"
"$esbuild_bin" "$entry" \
  --bundle \
  --platform=node \
  --target=node22 \
  --format=cjs \
  --outfile="$artifacts/$outfile" \
  --log-level=warning

# SAM copies this directory as the deployment package. Without an explicit
# CommonJS marker, the function inherits backend/package.json's "type": "module"
# and Lambda would try to load the CJS bundle as ESM.
printf '%s\n' '{"type":"commonjs"}' > "$artifacts/package.json"
