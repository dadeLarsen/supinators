# Supinators

A React + TypeScript port of the JavaFX Baseball Analytics final project. Supinators
ranks four-seam fastball movement outliers by comparing each pitcher against other
pitchers who throw with the same hand and share an arm-slot bucket, ranks them by how
much more they cut the ball than their peers, then opens a movement scatter plot for
the selected pitcher.

The backend runs as a Lambda behind an API Gateway HTTP API, defined in `template.yaml`
with AWS SAM. The stack also creates an S3 static website bucket for the frontend. The
frontend can still run against its demo dataset or the local `GET /outliers` handler.

## Project layout

```text
supinators/
├── frontend/       Vite + React 19 + TypeScript app
├── backend/        Lambda handler + scoring engine (local API; infra pending)
└── sample-data/    Raw Statcast CSV used to regenerate the demo fixture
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

The API writes one JSON log line per event to stdout; use `LOG_LEVEL=debug
npm run dev:api` for cache-hit detail, or see `backend/README.md` for the event list.

Then set `VITE_API_BASE_URL=http://localhost:3000` in `frontend/.env.local` to use the
real handler instead of the demo fixture.

## Test and deploy with AWS SAM

Install the AWS SAM CLI and Docker, then from the repository root build and run the
same Lambda handler locally behind a SAM HTTP API:

```bash
sam build
sam local start-api
```

In another terminal, run the frontend with `VITE_API_BASE_URL=http://127.0.0.1:3000`
in `frontend/.env.local`. SAM's local API requires Docker and serves
`http://127.0.0.1:3000/outliers`, including the existing hand filter and CORS behavior.

To create the AWS resources and publish the frontend:

```bash
sam deploy --guided
# Use the deployed API URL and bucket name from the stack outputs.
cd frontend
VITE_API_BASE_URL=https://<api-id>.execute-api.<region>.amazonaws.com/ npm run build
aws s3 sync dist/ s3://<frontend-bucket-name>/ --delete
```

The SAM stack creates the Lambda, HTTP API, and public S3 website bucket. The Lambda
package includes the current sample Statcast CSV; the frontend bucket serves the built
React app. This preserves the existing data/API behavior without requiring an S3 data
reader. The S3 website endpoint is HTTP-only; use CloudFront if HTTPS or a custom domain
is needed.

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

The backend must send CORS headers for the deployed frontend origin. The contract lives
in `frontend/src/types.ts`.

## Porting notes

| Java class | React/TypeScript replacement |
| --- | --- |
| `BaseballAnalyticsApp` | `App.tsx` with startup loading/error states |
| `MainListUI` / `TableView` | `components/PitcherTable.tsx` (sorting, search, selection) |
| `PitchPlotPopup` / `ScatterChart` | `components/MovementDialog.tsx` + `components/MovementChart.tsx` |
| `PitchRecord`, `MovementProfile`, `OutlierResult` | `src/types.ts` |
| `StatcastAPIClient` | To move into the Lambda ingestion layer |
| `OutlierEngine` | To move into the Lambda scoring layer |

UI behavior carried over from JavaFX: pitchers are ranked by deviation score descending,
scores are displayed to two decimals, the chart uses fixed −25 to 25 inch axes, and the
two markers keep the original rust (`#b24a35`) and amber (`#f2a93b`) colors.

The demo fixture generator (`frontend/scripts/generate-sample-data.mjs`) reproduces the
Java pipeline in Node, including a small Isolation Forest implementation. Scores may
differ slightly from Smile's implementation because the forest defaults are not identical.
