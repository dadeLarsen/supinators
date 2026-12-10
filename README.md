# Supinators

A React + TypeScript port of the JavaFX Baseball Analytics final project. Supinators
ranks four-seam fastball movement outliers by comparing each pitcher against other
pitchers who throw with the same hand and share an arm-slot bucket, ranks them by how
much more they cut the ball than their peers, then opens a movement scatter plot for
the selected pitcher.

The backend is a TypeScript scoring engine deployed as an AWS Lambda behind an API
Gateway HTTP API, with the raw Statcast CSV stored in a private S3 bucket. The SAM
template in `template.yaml` creates the whole stack, including a private S3 bucket and
CloudFront distribution for the built frontend. A scheduled ingest Lambda downloads the
Baseball Savant four-seam leaderboard and overwrites the CSV in S3, and the API Lambda
re-reads that object on every request, so fresh data appears without a redeploy. The
frontend runs against a demo dataset generated from real 2026 Statcast data, the local
`GET /outliers` handler in `backend/`, or the deployed API.

## Project layout

```text
supinators/
├── frontend/       Vite + React 19 + TypeScript app
├── backend/        Lambda handlers + scoring engine + Statcast ingest
├── scripts/        Data refresh, deploy, and manual ingest helpers
├── events/         Sample API Gateway and refresh events for `sam local invoke`
├── sample-data/    Raw Statcast CSV used to regenerate the demo fixture
├── template.yaml   AWS SAM stack (data S3 + Lambda + HTTP API + frontend S3/CloudFront)
├── samconfig.toml  Default deploy settings
└── Makefile        Build / local-run / deploy shortcuts
```

## Run the frontend

```bash
cd frontend
npm install
npm run dev
```

Vite starts on `http://localhost:5173`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server with HMR |
| `npm run build` | Type-check and create a production build |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the Vitest suite |
| `npm run lint` | Run Oxlint |
| `npm run generate:sample` | Rebuild the demo fixture from `sample-data/four-seam-2026.csv` |

## Run the backend locally

```bash
cd backend
npm install
npm run dev:api       # GET http://127.0.0.1:3000/outliers
npm test
npm run refresh:data  # re-download the Savant CSV with both throwing hands
```

The API writes one JSON log line per event to stdout. Use `LOG_LEVEL=debug
npm run dev:api` to see debug detail, or see `backend/README.md` for the event list.

Then set `VITE_API_BASE_URL=http://localhost:3000` in `frontend/.env.local` to use the
real handler instead of the demo fixture.

## Refresh Statcast data

The deploy stack includes `RefreshFunction`, a scheduled Lambda that downloads the
Baseball Savant four-seam leaderboard for both throwing hands, adds the `p_throws`
column, validates the result by scoring it, and overwrites the CSV in S3. It runs on
`rate(1 day)` by default.

```text
https://baseballsavant.mlb.com/statcast_search/csv
  ?all=false&hfPT=FF&hfSea=2026%7C&player_type=pitcher&gameType=R&pitcher_throws=R
```

(`pitcher_throws=L` is fetched separately; `hfSea` is the season plus `|`.)

After deploy, trigger it manually with:

```bash
make refresh                 # invokes RefreshFunction through CloudFormation outputs
# or
./scripts/refresh.sh
```

The deploy script also invokes it once after uploading the bundled CSV, so the first
deploy gets live data immediately. Set `SKIP_REFRESH=1` to skip that step. The schedule
and season are stack parameters:

```bash
./scripts/deploy.sh \
  --parameter-overrides StatcastSeason=2026 RefreshSchedule='rate(6 hours)'
```

For an offline/local refresh, write the CSV to disk instead:

```bash
npm --prefix backend run refresh:data
# node scripts/refresh-statcast.mjs 2026 sample-data/four-seam-2026.csv
```

Because the API Lambda reads S3 on every request, an ingest does not require a Lambda
redeploy; the next visitor gets the new data.

## Build and test the SAM app locally

The same `template.yaml` used for deployment can run through Docker on your machine.
Install the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
and Docker, then from the repository root:

```bash
make build-local   # sam build + embed the sample CSV in the Lambda artifact
make sam-local     # sam local start-api on http://127.0.0.1:3000
```

In another terminal, hit the API:

```bash
curl 'http://127.0.0.1:3000/outliers?hand=L'
curl 'http://127.0.0.1:3000/outliers?hand=R' | head
```

`make build-local` runs `sam build`, then copies `sample-data/four-seam-2026.csv` into
`.aws-sam/build/OutliersFunction/`. Local runs therefore need no AWS credentials and no
S3 bucket: `sam.local.env.json` clears `STATCAST_BUCKET` and points `STATCAST_CSV` at
that embedded copy.

The steps are also available individually:

```bash
sam validate
./scripts/build-local.sh
sam local start-api --env-vars sam.local.env.json --port 3000
```

To invoke the function once without starting the HTTP server:

```bash
sam local invoke OutliersFunction \
  --env-vars sam.local.env.json \
  --event events/outliers.json
```

On SELinux hosts (Fedora, RHEL), `build-local.sh` relabels `.aws-sam` automatically so
the runtime container can read the artifact. If `sam local` still reports permission
errors or a 502, run:

```bash
chcon -R -t container_file_t -l s0 .aws-sam
```

### Run the whole stack locally

With the API running from `make sam-local`, start the frontend against it in a second
terminal:

```bash
cd frontend
VITE_API_BASE_URL=http://127.0.0.1:3000 npm run dev
```

Open `http://localhost:5173`. The app now calls the SAM-hosted Lambda instead of the demo
fixture; `sam.local.env.json` already allows that origin. Requests are logged in the SAM
terminal, and the frontend shows the real pitcher list (775 rows from the sample CSV).
Local SAM reads the embedded copy in `.aws-sam`, so re-run `make build-local` after
editing the CSV. In Lambda, S3 is re-read on every request.

To confirm the API independently:

```bash
curl -s 'http://127.0.0.1:3000/outliers?hand=R' | node -e \
  'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length,"RHP"))'
```

## Deploy the stack

The stack is AWS SAM: a private S3 bucket for the CSV, a Node 22 Lambda with
`GetObject` access to that bucket, an HTTP API serving `GET /outliers` (plus `OPTIONS`
for preflight), and a second private S3 bucket served through CloudFront for the built
frontend. A separate scheduled Lambda fetches Savant data and writes it to the data
bucket. The API handler reads `STATCAST_BUCKET`/`STATCAST_KEY` in Lambda and falls back
to the local CSV everywhere else. It does not memoize the file: each request reads S3 and
recomputes the scores, so fresh Statcast data appears immediately.

Prerequisites: the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html),
the AWS CLI, Node 22 or newer (for the frontend build), and AWS credentials allowed to
create IAM roles, Lambda, API Gateway, S3, CloudFront, and EventBridge resources. Check
them from the repository root:

```bash
sam --version
aws --version
node --version
aws sts get-caller-identity   # must print your account, not an error
```

Install the dependencies once so the frontend build and Lambda bundling work:

```bash
npm --prefix frontend install
npm --prefix backend install
```

### Run the deploy

Open a normal terminal (not a restricted shell), then:

```bash
cd /path/to/supinators
./scripts/deploy.sh
```

`./` is required because the script is a path in the current directory. If you get
`Permission denied`, run `chmod +x scripts/deploy.sh` once, or invoke it through bash:
`bash scripts/deploy.sh`. The root `Makefile` wraps the same call, so `make deploy` is
equivalent.

Keep the terminal open until it prints `Deployed supinators`. The first deploy takes
roughly 10–20 minutes because CloudFront provisioning is slow; later deploys finish in a
couple of minutes. `samconfig.toml` already sets `confirm_changeset = false` and
`capabilities = CAPABILITY_IAM`, so there are no prompts, and SAM creates its own
artifact bucket (`resolve_s3 = true`). If the credentials lack permission for any of
those services, the deploy stops with an `AccessDenied` error and the stack is rolled
back.

The script:

1. runs `sam build` and `sam deploy` for the `supinators` stack;
2. uploads `sample-data/four-seam-2026.csv` to the data bucket;
3. invokes `RefreshFunction` so S3 holds live Savant data (unless `SKIP_REFRESH=1`);
4. builds the frontend with `VITE_API_BASE_URL` set to the deployed API URL;
5. syncs `frontend/dist` to the frontend bucket and invalidates CloudFront;
6. prints the API and CloudFront URLs.

Use `STACK_NAME=...` to deploy a different stack and `STATCAST_CSV=...` to upload a
different seed file. Set `SKIP_FRONTEND=1` to deploy only the API/data side, or
`SKIP_REFRESH=1` to keep the uploaded seed file. Extra arguments are passed through to
`sam deploy`, for example to add a custom domain origin:

```bash
./scripts/deploy.sh --parameter-overrides AllowedOrigins=https://supinators.example.com
```

`AllowedOrigins` defaults to `http://localhost:5173,https://*.cloudfront.net`, which
covers local development and the generated CloudFront distribution. If you override it,
include `https://*.cloudfront.net` or your frontend will fail the browser CORS check.

After a data refresh, the schedule picks it up automatically. To refresh immediately,
run `make refresh` (or `./scripts/refresh.sh`); no Lambda redeploy is needed. To publish
a frontend change without touching the backend, run the `FrontendUploadCommand` and
`FrontendInvalidateCommand` outputs, or `./scripts/deploy.sh` again. See
`backend/README.md` for stack details and outputs.

### After the deploy

The script prints the API URL, the CSV location, and the CloudFront `Frontend:` URL. Open
the frontend URL, then confirm the API independently:

```bash
API=$(aws cloudformation describe-stacks --stack-name supinators \
  --query "Stacks[0].Outputs[?OutputKey=='ApiBaseUrl'].OutputValue" --output text)

curl -s "$API/outliers?hand=R" | node -e \
  'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length,"RHP"))'
curl -s "$API/outliers?hand=L" | node -e \
  'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length,"LHP"))'
curl -s -o /dev/null -w 'invalid hand: %{http_code}\n' "$API/outliers?hand=X"  # 400
curl -s -D - -o /dev/null "$API/outliers" | grep -i cache-control             # no-store
```

The seed CSV scores 559 RHP and 216 LHP (775 total). A live Savant refresh downloads
about 1177 RHP and 410 LHP rows and scores roughly 776 pitchers, because a few lack
usable movement or arm-angle data. To print every stack output, including the ready-made
upload, refresh, and invalidation commands:

```bash
aws cloudformation describe-stacks --stack-name supinators \
  --query "Stacks[0].Outputs" --output table
```

### Tear down

Capture the retained bucket names first, then delete the stack:

```bash
DATA_BUCKET=$(aws cloudformation describe-stacks --stack-name supinators \
  --query "Stacks[0].Outputs[?OutputKey=='DataBucketName'].OutputValue" --output text)
FRONTEND_BUCKET=$(aws cloudformation describe-stacks --stack-name supinators \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" --output text)

sam delete --stack-name supinators
```

Both S3 buckets use `DeletionPolicy: Retain`, so they survive the stack deletion. Empty
and remove them separately:

```bash
aws s3 rm "s3://${DATA_BUCKET}" --recursive && aws s3 rb "s3://${DATA_BUCKET}"
aws s3 rm "s3://${FRONTEND_BUCKET}" --recursive && aws s3 rb "s3://${FRONTEND_BUCKET}"
```

If CloudFormation refuses to delete an enabled CloudFront distribution, disable it in the
CloudFront console (or with `aws cloudfront update-distribution`), wait for the status to
return to `Deployed`, then rerun `sam delete`. SAM's own artifact bucket is not part of
the stack and is safe to leave in place.

## Data modes

The frontend calls `GET {VITE_API_BASE_URL}/outliers` when `VITE_API_BASE_URL` is set.
With no value (the default), it loads `public/data/outliers.json`, a demo fixture
generated from 2026 Baseball Savant Statcast four-seam fastball data. The CSV and demo
fixture include both right- and left-handed pitchers; peer averages and anomaly scores
are computed within each throwing hand. The default ranking is the cut (supination)
score — how much closer to 0 a pitcher's horizontal break is than their hand/slot peers.

```bash
# frontend/.env.local
VITE_API_BASE_URL=http://localhost:3000
```

The expected response is an array of `OutlierResult` objects. Add `?hand=R` or
`?hand=L` to narrow it to one throwing hand:

```json
[
  {
    "pitcherName": "Nance, Tommy",
    "pitchingHand": "R",
    "armSlotCategory": "High 3/4 Slot",
    "actualMovement": { "horizBreak": 15, "inducedVertBreak": 11.16 },
    "slotAverageMovement": { "horizBreak": 5.532, "inducedVertBreak": 16.7378 },
    "supinationScore": -9.468,
    "deviationScore": 16.8513,
    "mlAnomalyScore": 0.5335
  }
]
```

The backend sends CORS headers for `http://localhost:5173` and any
`https://*.cloudfront.net` origin by default; set `ALLOWED_ORIGINS` (or the
`AllowedOrigins` stack parameter) to change that. API responses are sent with
`cache-control: no-store`, so browsers and proxies re-fetch the pitcher list. The
contract lives in `frontend/src/types.ts`.

## Porting notes

| Java class | React/TypeScript replacement |
| --- | --- |
| `BaseballAnalyticsApp` | `App.tsx` with startup loading/error states |
| `MainListUI` / `TableView` | `components/PitcherTable.tsx` (sorting, search, selection) |
| `PitchPlotPopup` / `ScatterChart` | `components/MovementDialog.tsx` + `components/MovementChart.tsx` |
| `PitchRecord`, `MovementProfile`, `OutlierResult` | `src/types.ts` |
| `StatcastAPIClient` | `backend/src/data-source.ts` (S3 in Lambda, local CSV otherwise) |
| `OutlierEngine` | `backend/src/scoring.ts` |

UI behavior carried over from JavaFX: pitchers are ranked by deviation score descending,
scores are displayed to two decimals, the chart uses fixed −25 to 25 inch axes, and the
two markers keep the original rust (`#b24a35`) and amber (`#f2a93b`) colors.

The demo fixture generator (`frontend/scripts/generate-sample-data.mjs`) reproduces the
Java pipeline in Node, including a small Isolation Forest implementation. Scores may
differ slightly from Smile's implementation because the forest defaults are not identical.

## Next steps

Deploy with `./scripts/deploy.sh`, then open the printed `FrontendUrl`. Add CI plus
CloudWatch alarms. See `backend/README.md` for the remaining operations work.
