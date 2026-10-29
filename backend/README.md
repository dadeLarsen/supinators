# Supinators backend

The TypeScript scoring engine and the `GET /outliers` Lambda handler. Scoring is
complete and runs locally; S3 ingestion and the API Gateway stack are still to come
(phases 1 and 3 below).

## Current state

| Piece | Status |
| --- | --- |
| CSV parsing, aggregation, arm-slot bucketing | Done (`src/csv.ts`, `src/scoring.ts`) |
| Isolation Forest + deviation score | Done, byte-identical to the demo fixture |
| `GET /outliers` handler (payload v2.0, CORS, errors) | Done (`src/handler.ts`) |
| Structured JSON request logging | Done (`src/logging.ts`) |
| Local API server | Done (`src/dev-server.ts`) |
| Reading the CSV from S3 | Not started (`src/data-source.ts` reads disk) |
| API Gateway / SAM / CDK stack | Not started |

## Run the local API

Node 22.18+ runs the TypeScript directly; there is no build step yet and no runtime
dependencies.

```bash
cd backend
npm install            # typescript + @types/node (dev only)
npm run dev:api        # GET http://127.0.0.1:3000/outliers
npm test               # node --test
npm run typecheck
```

Then point the frontend at it:

```bash
# frontend/.env.local
VITE_API_BASE_URL=http://localhost:3000
```

`src/data-source.ts` reads `../sample-data/four-seam-2026.csv` by default. Override it
with `STATCAST_CSV=/path/to/file.csv`. CORS allows `http://localhost:5173` unless
`ALLOWED_ORIGINS` is set to a comma-separated list. Both values are environment
variables only for now; Lambda configuration arrives with the infra phase.

The handler accepts `/outliers` and stage-prefixed paths such as `/prod/outliers`, and
returns a top-level `OutlierResult[]` array. It handles `OPTIONS` preflights itself so
it also works behind a Lambda Function URL without gateway-managed CORS.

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
| `statcast.csv.loaded` | info | Cold start only. `source`, `bytes`, `durationMs`. |
| `outliers.computed` | info | Cold start only. `pitcherCount`, `csvBytes`, `durationMs`. |
| `outliers.cache_hit` | debug | Warm invocation reusing the memoized results. |
| `statcast.csv.load_failed` | error | CSV read failed; the cache is cleared so the next request retries. |

Set `LOG_LEVEL` to `debug`, `info` (default), `warn`, or `error`:

```bash
LOG_LEVEL=debug npm run dev:api
```

In Lambda this becomes an environment variable on the function. The payload (pitch
rows, pitcher names, headers) is never logged. Log group retention, metric filters, and
alarms are still part of Phase 5.

Once deployed, a Logs Insights query for latency and error rate:

```sql
fields @timestamp, level, message, statusCode, durationMs, requestId
| filter message = "http.request"
| stats count() as requests, avg(durationMs) as avgMs, pct(durationMs, 95) as p95Ms by statusCode
```

## Target architecture

```text
S3 bucket (raw Statcast CSV)
        │
        ▼
AWS Lambda (TypeScript)  ──►  parse CSV, aggregate pitchers, score outliers
        │
        ▼
Function URL / API Gateway  ──►  GET /outliers
        │
        ▼
React frontend (VITE_API_BASE_URL)
```

## Phase 1 — Data in S3

- Create the bucket and key layout, for example `raw/statcast/four-seam-2026.csv`.
- Upload `../sample-data/four-seam-2026.csv` as the first real object.
- Decide whether the bucket also stores processed/scored JSON or only raw CSV.
- Keep the bucket private; only Lambda should read it.

## Phase 2 — Lambda scoring engine (ported; S3 read pending)

- Port `StatcastAPIClient` and `OutlierEngine` to TypeScript.
- Read the CSV object from S3, keep `player_name`, `api_break_x_arm`,
  `api_break_z_induced`, and `arm_angle`, and drop rows with missing values.
- Convert break values from feet to inches (`× 12`).
- Aggregate by pitcher, classify arm slots with the existing thresholds
  (`≤15`, `≤25`, `≤45`, `≤55`, otherwise extreme over-the-top), and compute each
  slot's average movement.
- Compute the Isolation Forest anomaly score and the combined deviation score.
- Return the same JSON shape the frontend already consumes (`frontend/src/types.ts`).
- Add unit tests against the sample CSV and compare a few values with the Java output.
- Open decision: compute per request or precompute after each upload and cache JSON.

Done locally: everything except reading from S3. `test/scoring.test.ts` asserts
`computeOutliers` is identical to `frontend/public/data/outliers.json` for the full
sample CSV. Swapping `loadCsv` in `src/data-source.ts` for an S3 `GetObject` is the
remaining piece.

## Phase 3 — API layer (next step)

- Expose `GET /outliers` through a Lambda Function URL or API Gateway.
- Add CORS for local development and the deployed frontend origin.
- Use environment variables for the bucket name and object key.
- Apply least-privilege IAM (`s3:GetObject` on the data prefix only).
- Consider caching (Lambda warmer, API Gateway cache, or CloudFront) since the source
  data changes infrequently.

The handler in `src/handler.ts` is written against API Gateway payload v2.0, so the
remaining work is a stack that wires an HTTP API (`GET /outliers`) to it. Prefer the
HTTP API over a REST API here: cheaper, native CORS, and no request/response mapping
templates. Use the `$default` stage so the base URL is
`https://<api-id>.execute-api.<region>.amazonaws.com` and `VITE_API_BASE_URL` needs no
stage suffix. The Lambda needs `STATCAST_BUCKET`/`STATCAST_KEY` once `data-source.ts`
moves to S3, plus `s3:GetObject` scoped to the raw prefix.

## Phase 4 — Wire up the frontend

- Set `VITE_API_BASE_URL` in the frontend environment.
- Verify loading, retry, empty, and error states against the real API.
- Keep the demo fixture as an offline fallback if useful.
- Decide whether to remove the "Demo data" badge once the API is live (it is driven by
  whether `VITE_API_BASE_URL` is set).

## Phase 5 — Deployment and operations

- Choose infrastructure as code (AWS SAM or CDK).
- Add deploy scripts and a GitHub Actions pipeline.
- Add logging/metrics/alarms for Lambda errors and duration. Structured JSON logging is
  already in place; this phase adds log retention, metric filters, and alarms.
- Document bucket setup and the data refresh procedure.

## Contract reminder

`GET /outliers` should return `OutlierResult[]`:

```ts
interface OutlierResult {
  pitcherName: string
  armSlotCategory?: string
  actualMovement: { horizBreak: number; inducedVertBreak: number }
  slotAverageMovement: { horizBreak: number; inducedVertBreak: number }
  deviationScore: number
  mlAnomalyScore: number
}
```
