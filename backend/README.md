# Supinators backend

The TypeScript scoring engine and the `GET /outliers` Lambda handler. Scoring is
complete, including righty/lefty peer groups, a cut/supination score used as the
default ranking, and an optional `?hand=R|L` response filter. The SAM stack in
`../template.yaml` deploys it with the CSV in S3 behind an API Gateway HTTP API.

## Current state

| Piece | Status |
| --- | --- |
| CSV parsing, aggregation, arm-slot bucketing | Done (`src/csv.ts`, `src/scoring.ts`) |
| `p_throws` parsing, hand-scoped peer groups and forests | Done (`src/scoring.ts`) |
| Isolation Forest + deviation score | Done, byte-identical to the demo fixture |
| Cut/supination score (default ranking) | Done (`src/scoring.ts`) |
| `GET /outliers` handler (payload v2.0, CORS, `?hand=R\|L`, errors) | Done (`src/handler.ts`) |
| Structured JSON request logging | Done (`src/logging.ts`) |
| Local API server | Done (`src/dev-server.ts`) |
| Reading the CSV from S3 (local fallback for dev/tests) | Done (`src/data-source.ts`) |
| Scheduled Statcast fetch → S3 ingest | Done (`src/statcast.ts`, `src/refresh-handler.ts`) |
| SAM stack: data S3 bucket, Lambda, HTTP API, ingest Lambda, frontend S3 + CloudFront | Done (`../template.yaml`) |
| Lambda bundle | Done (`npm run build:lambda`, `scripts/build-lambda.sh`) |

## Run the local API

Node 22.18+ runs the TypeScript directly for local development and tests. Lambda
deployment bundles `src/handler.ts` with esbuild, including a pinned
`@aws-sdk/client-s3`, so the function does not depend on the runtime's SDK build.

```bash
cd backend
npm install              # includes the AWS SDK and dev tooling
npm run dev:api          # GET http://127.0.0.1:3000/outliers
npm test                 # node --test
npm run typecheck
npm run build:lambda     # writes dist/handler.js for inspection
npm run refresh:data     # re-download the Savant CSV from both throwing hands
```

Then point the frontend at it:

```bash
# frontend/.env.local
VITE_API_BASE_URL=http://localhost:3000
```

`src/data-source.ts` reads `s3://$STATCAST_BUCKET/$STATCAST_KEY` when
`STATCAST_BUCKET` is set (the deployed Lambda configuration), and otherwise falls back
to `../sample-data/four-seam-2026.csv`. Override the local path with
`STATCAST_CSV=/path/to/file.csv`. Nothing is memoized: every request re-reads the CSV
and recomputes the scores, so uploading a new object takes effect on the next request.
CORS allows `http://localhost:5173` and `https://*.cloudfront.net` by default; set
`ALLOWED_ORIGINS` to a comma-separated list to change it (exact origins and `*`
wildcards are both supported). API responses send `cache-control: no-store` so browsers
and intermediaries also re-fetch the list.

## Statcast ingestion

`src/statcast.ts` is the shared fetcher. It requests the Savant CSV leaderboard once per
throwing hand and inserts `p_throws` after `player_id`:

```text
https://baseballsavant.mlb.com/statcast_search/csv
  ?all=false&hfPT=FF&hfSea=2026%7C&player_type=pitcher&gameType=R&pitcher_throws=R
```

`hfSea` is `{season}|`; the `L` hand is fetched with `pitcher_throws=L`. Rows from both
responses are sorted by pitch count.

`src/refresh-handler.ts` is the ingest Lambda. It:

1. fetches both leaderboards through `src/statcast.ts`;
2. runs `computeOutliers` on the combined CSV as a validation gate;
3. only then calls S3 `PutObject` with `text/csv` and `cache-control: no-store`.

A Savant error page, a truncated download, or a CSV that no longer scores leaves the
existing object untouched and fails the invocation.

`template.yaml` runs it as `RefreshFunction` on an EventBridge schedule
(`rate(1 day)` by default). `StatcastSeason` controls the season and `RefreshSchedule`
controls the cadence:

```bash
make refresh        # invoke the deployed function now
./scripts/refresh.sh
```

For local/offline work, `npm run refresh:data` (or
`node scripts/refresh-statcast.mjs 2026 /tmp/four-seam.csv`) writes the same CSV to disk
instead of S3.

The handler accepts `/outliers` and stage-prefixed paths such as `/prod/outliers`, and
returns a top-level `OutlierResult[]` array. It handles `OPTIONS` preflights itself, so
CORS behaves the same locally and behind API Gateway.

Use `?hand=R` or `?hand=L` to narrow the response to one throwing hand (invalid values
return 400). Every result also carries `pitchingHand`, and scoring itself is scoped by
hand: righties only see righty peers and lefties only see lefty peers, both for the arm
slot average and for the Isolation Forest anomaly baseline.

Results are ordered by `supinationScore` descending, with `deviationScore` as a tie-break.
The supination score is `slotAverageMovement.horizBreak - actualMovement.horizBreak`:
because Statcast's arm-relative break is positive for both hands, a positive score means
the pitcher's horizontal break is closer to 0 (more cut) than their hand/slot peers.
There is no hard cutoff — the score is continuous.

## Data source and handedness

The sample CSV includes a `p_throws` column with real throwing hands. The old export
was filtered to right-handers only; the shared fetcher (`src/statcast.ts`, used by both
the ingest Lambda and `scripts/refresh-statcast.mjs`) calls Baseball Savant with
`pitcher_throws=R` and `pitcher_throws=L`, tags the rows, and combines them:

```bash
npm run refresh:data              # current season (2026)
node ../scripts/refresh-statcast.mjs 2025 /tmp/four-seam-2025.csv
```

Rows with a blank or unrecognized `p_throws` are skipped. Arm angle is not used as a
handedness proxy — sidearm right-handers have negative angles, so that heuristic puts
them in the lefty bucket. `p_throws` is therefore a required column in any CSV the
Lambda scores.

## Logging

Every line is a JSON object written to stdout (`debug`, `info`) or stderr (`warn`,
`error`), which is exactly what Lambda forwards to CloudWatch Logs.

```json
{"service":"supinators-api","requestId":"req-1","method":"GET","path":"/outliers","statusCode":200,"durationMs":103.2,"timestamp":"2026-10-29T03:41:06.527Z","level":"info","message":"http.request"}
```

| Event | Level | When |
| --- | --- | --- |
| `http.request` | info / warn / error | Every request; warn for 4xx, error for 5xx. Includes `statusCode`, `durationMs`, `requestId` (API Gateway), `awsRequestId` (Lambda), and `origin`/`originAllowed` when sent. |
| `outliers.compute_failed` | error | Scoring or data loading failed. Includes `errorName`, `errorMessage`, `errorStack`. The response stays a sanitized 500. |
| `statcast.csv.loaded` | info | Every request after the CSV is read. `source`, `bytes`, `durationMs`. |
| `outliers.computed` | info | Every request after scoring. `pitcherCount`, `csvBytes`, `durationMs`. |
| `statcast.csv.load_failed` | error | CSV read failed; the response is a sanitized 500 and the next request retries. |
| `statcast.refreshed` | info | Ingest Lambda wrote a new CSV to S3. Includes `season`, `bucket`, `key`, `totalCount`, `scoredCount`, `bytes`, `durationMs`. |
| `statcast.refresh_failed` | error | Savant fetch, validation, or S3 upload failed; the existing object is left untouched. Includes `errorName`, `errorMessage`, `errorStack`. |

Set `LOG_LEVEL` to `debug`, `info` (default), `warn`, or `error`:

```bash
LOG_LEVEL=debug npm run dev:api
```

In Lambda this becomes an environment variable on the function. The payload (pitch
rows, pitcher names, headers) is never logged. Log group retention, metric filters, and
alarms are part of the operations work below.

Once deployed, a Logs Insights query for latency and error rate:

```sql
fields @timestamp, level, message, statusCode, durationMs, requestId
| filter message = "http.request"
| stats count() as requests, avg(durationMs) as avgMs, pct(durationMs, 95) as p95Ms by statusCode
```

## Target architecture

```text
Baseball Savant CSV leaderboard (R + L)
        │  scheduled EventBridge trigger
        ▼
RefreshFunction  ──►  validate with scoring  ──►  S3 data bucket (raw Statcast CSV)
                                                         │
                                                         │  GetObject every request
                                                         ▼
AWS Lambda (TypeScript)  ──►  parse CSV, aggregate pitchers, score outliers
        │
        ▼
API Gateway HTTP API  ──►  GET /outliers  ──►  React frontend (browser)

S3 frontend bucket (private)  ──►  CloudFront  ──►  React build
```

## Deploy (SAM)

`../template.yaml` defines the whole stack:

| Resource | Notes |
| --- | --- |
| `DataBucket` | Private S3 bucket, AES256 default encryption, `Retain` on stack delete. |
| `OutliersFunction` | `nodejs22.x`, 512 MB / 15 s by default, built by `Makefile` → `scripts/build-lambda.sh`. |
| `RefreshFunction` | `nodejs22.x`, 512 MB / 60 s, scheduled ingest; built from `src/refresh-handler.ts`. |
| `HttpApi` | HTTP API on the `$default` stage, routes `GET /outliers` and `OPTIONS /outliers`. |
| `FrontendBucket` | Private S3 bucket for the built frontend, AES256 encryption, `Retain`. |
| `FrontendDistribution` | CloudFront distribution using Origin Access Control; SPA fallback to `index.html`. |

`OutliersFunction` gets `STATCAST_BUCKET`, `STATCAST_KEY`, `STATCAST_CSV` (empty in
Lambda, the bucket wins), `ALLOWED_ORIGINS`, and `LOG_LEVEL`, plus `s3:GetObject` scoped
to the exact CSV object. `RefreshFunction` gets `STATCAST_BUCKET`, `STATCAST_KEY`,
`STATCAST_SEASON`, and `LOG_LEVEL`, plus `s3:PutObject` on the same object. The
`$default` stage means the API base URL has no `/prod` suffix.

### Test the stack locally

From the repository root, with the SAM CLI and Docker installed:

```bash
make build-local   # sam build, then embed sample-data/four-seam-2026.csv
make sam-local     # serve http://127.0.0.1:3000
make sam-validate  # template validation only
```

`scripts/build-local.sh` copies the CSV into `.aws-sam/build/OutliersFunction/`,
while `sam.local.env.json` clears `STATCAST_BUCKET` and sets
`STATCAST_CSV=/var/task/four-seam-2026.csv`. That keeps local runs offline and on the
same bundled CSV that `frontend/public/data/outliers.json` was generated from.

```bash
curl 'http://127.0.0.1:3000/outliers?hand=L'
sam local invoke OutliersFunction --env-vars sam.local.env.json \
  --event events/outliers.json
```

`build-local.sh` relabels `.aws-sam` for SELinux automatically. If Docker still cannot
read the mount on Fedora/RHEL, run `chcon -R -t container_file_t -l s0 .aws-sam`.

```bash
# From the repository root
sam validate
sam build
sam deploy                  # uses samconfig.toml: stack "supinators", CAPABILITY_IAM
./scripts/deploy.sh         # build + deploy + CSV + frontend + invalidation
```

`scripts/deploy.sh` reads `STACK_NAME` and `STATCAST_CSV`, deploys the stack, uploads the
seed CSV, invokes `RefreshFunction` to pull live Savant data, builds the frontend with
the deployed API URL, syncs `frontend/dist` to the frontend bucket, invalidates
CloudFront, and prints the API/frontend URLs. Set `SKIP_FRONTEND=1` to skip the frontend
and `SKIP_REFRESH=1` to keep the uploaded seed file. Extra arguments go to `sam deploy`:

```bash
./scripts/deploy.sh \
  --parameter-overrides AllowedOrigins=https://supinators.example.com
```

`AllowedOrigins` defaults to `http://localhost:5173,https://*.cloudfront.net`. If you
override it, keep the CloudFront wildcard (or your own domain) or browser requests from
the deployed frontend will fail CORS.

Change the object key or other defaults with `--parameter-overrides StatcastKey=...`
or edit `samconfig.toml`. `StatcastSeason` controls which season the ingest Lambda
downloads; if you switch seasons, update `StatcastKey` too so the object name matches.
Useful stack outputs:

| Output | Use |
| --- | --- |
| `ApiBaseUrl` | API Gateway endpoint; baked into the frontend build. |
| `OutliersUrl` | Full `GET /outliers` URL. |
| `DataBucketName`, `StatcastKey` | Bucket/key for data uploads. |
| `UploadCommand` | Ready-made `aws s3 cp` for seeding/restoring the CSV. |
| `RefreshFunctionName`, `RefreshCommand` | Ingest Lambda and a ready-made `aws lambda invoke`. |
| `FrontendUrl` | Public CloudFront URL for the app. |
| `FrontendBucketName`, `FrontendDistributionId` | Publish/invalidate targets. |
| `FrontendUploadCommand`, `FrontendInvalidateCommand` | Ready-made publish commands. |

The schedule refreshes S3 automatically. To refresh immediately, run `make refresh` or
the `RefreshCommand` output. The API Lambda reads S3 on every request, so new data is
visible with no redeploy and no container recycle. `npm run refresh:data` is the local
disk-only variant used to regenerate the sample CSV/demo fixture.

`test/scoring.test.ts` still asserts `computeOutliers` reproduces
`frontend/public/data/outliers.json` byte-for-byte from the sample CSV.

## Next steps — frontend

- Verify loading, retry, empty, and error states against the deployed API.
- Keep the demo fixture as an offline fallback; it is used when `VITE_API_BASE_URL`
  is empty.
- Decide whether to remove the "Demo data" badge once everyone uses the deployed site
  (it is driven by whether `VITE_API_BASE_URL` is set at build time).

## Next steps — operations

- Add a GitHub Actions pipeline for tests and `sam deploy`.
- Add log retention, metric filters, and alarms for Lambda errors and latency.
  Structured JSON logging is already in place.
- Alert on `statcast.refresh_failed` so a Savant outage or format change is noticed.
- Add a custom domain and ACM certificate to the CloudFront distribution if desired.

## Contract reminder

`GET /outliers` should return `OutlierResult[]`:

```ts
interface OutlierResult {
  pitcherName: string
  pitchingHand: 'R' | 'L'
  armSlotCategory?: string
  actualMovement: { horizBreak: number; inducedVertBreak: number }
  slotAverageMovement: { horizBreak: number; inducedVertBreak: number }
  supinationScore: number
  deviationScore: number
  mlAnomalyScore: number
}
```
