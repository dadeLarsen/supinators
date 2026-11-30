# Supinators backend

The TypeScript scoring engine and the `GET /outliers` Lambda handler. Scoring is
complete and runs locally, including righty/lefty peer groups, a cut/supination
score used as the default ranking, and an optional `?hand=R|L` response filter.
AWS SAM defines the Lambda, API Gateway HTTP API, and S3 frontend website. The
Lambda currently reads the bundled sample CSV; live CSV ingestion from S3 is not
implemented.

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
| Reading the CSV from S3 | Not started (`src/data-source.ts` reads the packaged sample CSV) |
| AWS SAM API, Lambda, and frontend bucket | Defined in `../template.yaml` |

## Run the local API

Node 22.18+ runs the TypeScript API directly. It has no runtime dependencies.

```bash
cd backend
npm install              # typescript + @types/node (dev only)
npm run dev:api          # GET http://127.0.0.1:3000/outliers
npm test                 # node --test
npm run typecheck
npm run refresh:data     # re-download the Savant CSV from both throwing hands
```

Then point the frontend at it:

```bash
# frontend/.env.local
VITE_API_BASE_URL=http://localhost:3000
```

`src/data-source.ts` reads `../sample-data/four-seam-2026.csv` by default. Override it
with `STATCAST_CSV=/path/to/file.csv`. CORS allows `http://localhost:5173` unless
`ALLOWED_ORIGINS` is set to a comma-separated list. SAM sets both variables for the
packaged Lambda.

The handler accepts `/outliers` and stage-prefixed paths such as `/prod/outliers`, and
returns a top-level `OutlierResult[]` array. It handles `OPTIONS` preflights itself so
it also works behind a Lambda Function URL without gateway-managed CORS.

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
was filtered to right-handers only; `scripts/refresh-statcast.mjs` fetches both
leaderboards using Baseball Savant's `pitcher_throws=R` and `pitcher_throws=L` URL
parameters, tags the rows, and writes the combined file:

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
| `statcast.csv.loaded` | info | Cold start only. `source`, `bytes`, `durationMs`. |
| `outliers.computed` | info | Cold start only. `pitcherCount`, `csvBytes`, `durationMs`. |
| `outliers.cache_hit` | debug | Warm invocation reusing the memoized results. |
| `statcast.csv.load_failed` | error | CSV read failed; the cache is cleared so the next request retries. |

Set `LOG_LEVEL` to `debug`, `info` (default), `warn`, or `error`:

```bash
LOG_LEVEL=debug npm run dev:api
```

## AWS SAM

From the repository root, build the Lambda artifact and start API Gateway locally:

```bash
sam build
sam local start-api
```

This requires Docker. The build bundles the TypeScript handler and includes the sample
CSV at the same path used by the Lambda configuration. `sam local start-api` exposes
`GET /outliers` on `http://127.0.0.1:3000`, with the same API Gateway payload-v2 event,
query filter, and CORS handling as the deployed HTTP API.

`sam deploy --guided` creates the Lambda, `$default` HTTP API stage, and S3 static
website bucket. Build the frontend with the `ApiUrl` stack output as
`VITE_API_BASE_URL`, then sync `frontend/dist/` to the `FrontendBucketName` output.
The bucket is publicly readable for website hosting; its S3 website endpoint is HTTP.

In Lambda this becomes an environment variable on the function. The payload (pitch
rows, pitcher names, headers) is never logged. Log group retention, metric filters, and
alarms are still part of Phase 5.

Once deployed, a Logs Insights query for latency and error rate:

```sql
fields @timestamp, level, message, statusCode, durationMs, requestId
| filter message = "http.request"
| stats count() as requests, avg(durationMs) as avgMs, pct(durationMs, 95) as p95Ms by statusCode
```

## Deployed architecture

```text
React frontend (S3 static website)
        │
        ▼
API Gateway HTTP API  ──►  AWS Lambda
        │
        ▼
Packaged sample CSV  ──►  parse, aggregate, score outliers
```

## Phase 1 — Data in S3

- Create the bucket and key layout, for example `raw/statcast/four-seam-2026.csv`.
- Upload `../sample-data/four-seam-2026.csv` as the first real object.
- Decide whether the bucket also stores processed/scored JSON or only raw CSV.
- Keep the bucket private; only Lambda should read it.

## Phase 2 — Lambda scoring engine (ported; S3 read pending)

- Port `StatcastAPIClient` and `OutlierEngine` to TypeScript.
- Read the CSV object from S3, keep `player_name`, `p_throws`, `api_break_x_arm`,
  `api_break_z_induced`, and `arm_angle`, and drop rows with missing values.
- Convert break values from feet to inches (`× 12`).
- Aggregate by (throwing hand, pitcher), classify arm slots with the existing
  thresholds (`≤15`, `≤25`, `≤45`, `≤55`, otherwise extreme over-the-top), and
  compute each hand/slot bucket's average movement.
- Fit one Isolation Forest per throwing hand and compute the combined deviation score.
- Compute the cut/supination score against the hand/slot peer average and rank by it.
- Return the same JSON shape the frontend already consumes (`frontend/src/types.ts`).
- Add unit tests against the sample CSV and compare a few values with the Java output.
- Open decision: compute per request or precompute after each upload and cache JSON.

Done locally: everything except reading from S3. `test/scoring.test.ts` asserts
`computeOutliers` is identical to `frontend/public/data/outliers.json` for the full
sample CSV. Swapping `loadCsv` in `src/data-source.ts` for an S3 `GetObject` is the
remaining piece.

## API layer

- Expose `GET /outliers` through a Lambda Function URL or API Gateway; support
  `?hand=R|L` (already implemented in the handler).
- Add CORS for local development and the deployed frontend origin.
- Use environment variables for the bucket name and object key.
- Apply least-privilege IAM (`s3:GetObject` on the data prefix only).
- Consider caching (Lambda warmer, API Gateway cache, or CloudFront) since the source
  data changes infrequently.

The handler in `src/handler.ts` is written against API Gateway payload v2.0. The SAM
template wires it to an HTTP API with a `$default` stage and `GET`/`OPTIONS /outliers`,
so `VITE_API_BASE_URL` needs no stage suffix. Reading the source CSV from S3 remains a
separate future change; the current Lambda packages the same sample CSV used locally.

## Phase 4 — Wire up the frontend

- Set `VITE_API_BASE_URL` in the frontend environment.
- Verify loading, retry, empty, and error states against the real API.
- Keep the demo fixture as an offline fallback if useful.
- Decide whether to remove the "Demo data" badge once the API is live (it is driven by
  whether `VITE_API_BASE_URL` is set).

## Deployment and operations

- Add a GitHub Actions deployment pipeline.
- Add logging/metrics/alarms for Lambda errors and duration. Structured JSON logging is
  already in place; this phase adds log retention, metric filters, and alarms.
- Document bucket setup and the data refresh procedure.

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
