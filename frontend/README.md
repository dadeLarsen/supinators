# Supinators frontend

Vite + React 19 + TypeScript. The app is intentionally backend-agnostic: it reads the
typed `OutlierResult[]` contract from either the demo fixture or the deployed Lambda API.
`../scripts/deploy.sh` builds it with the API URL baked in and publishes the output to
S3 behind CloudFront.

## Commands

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # Vitest + Testing Library
npm run lint         # Oxlint
npm run build        # tsc + production bundle
npm run generate:sample
```

## Key files

```text
src/
├── App.tsx                     Page layout, loading/error states, dialog selection
├── types.ts                    Shared API contract
├── api/outliers.ts             API client with demo-fixture fallback
├── hooks/useOutliers.ts        Fetch lifecycle + retry
├── lib/outliers.ts             Ranking, formatting, search helpers
└── components/
    ├── PitcherTable.tsx        Sortable, searchable rankings table
    ├── MovementDialog.tsx      Accessible modal with chart + score details
    ├── MovementChart.tsx       Recharts scatter comparison
    ├── BrandMark.tsx           Inline baseball logo
    └── icons.tsx               Small inline SVG icons
```

## Demo data

`public/data/outliers.json` is generated from
`../sample-data/four-seam-2026.csv` with `npm run generate:sample`. The app marks this
data as "Demo data" in the header. Set `VITE_API_BASE_URL` to use the API instead.

## Testing notes

`src/test/setup.ts` polyfills the `<dialog>` methods and `ResizeObserver` that jsdom
does not implement. The tests cover ranking/formatting helpers, table sorting and
filtering, the dialog flow, and the page-level success/error states.
