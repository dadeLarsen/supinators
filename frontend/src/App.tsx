import { lazy, Suspense, useMemo, useState } from 'react'
import './App.css'
import { BrandMark } from './components/BrandMark'
import { PitcherTable } from './components/PitcherTable'
import { WarningIcon } from './components/icons'
import { isUsingSampleData } from './api/outliers'
import { useOutliers } from './hooks/useOutliers'
import { rankOutliers } from './lib/outliers'
import type { OutlierResult } from './types'

// The chart library is only needed once a pitcher is opened, so keep it out of
// the initial bundle.
const MovementDialog = lazy(() =>
  import('./components/MovementDialog').then((module) => ({
    default: module.MovementDialog,
  })),
)

const EMPTY_RESULTS: OutlierResult[] = []

function LoadingState() {
  return (
    <div className="state-card" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <div>
        <h2>Loading pitch data</h2>
        <p>Fetching 2026 four-seam fastballs and scoring arm-slot outliers.</p>
      </div>
    </div>
  )
}

function ErrorState({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="state-card state-card--error" role="alert">
      <WarningIcon className="state-card__icon" />
      <div>
        <h2>Unable to load baseball analytics data</h2>
        <p>{message}</p>
      </div>
      <button type="button" className="button button--primary" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

function App() {
  const outliers = useOutliers()
  const [selected, setSelected] = useState<OutlierResult | null>(null)

  const results =
    outliers.status === 'ready' ? outliers.results : EMPTY_RESULTS
  const rankedResults = useMemo(() => rankOutliers(results), [results])
  const pitcherCount = outliers.status === 'ready' ? results.length : null

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <div className="brand__text">
            <span className="brand__name">Supinators</span>
            <span className="brand__tagline">Four-seam movement lab</span>
          </div>
        </div>
        <div className="topbar__meta">
          {isUsingSampleData && <span className="demo-badge">Demo data</span>}
          <span className="season-chip">
            <span className="season-chip__dot" aria-hidden="true" />
            2026 Season
          </span>
        </div>
      </header>

      <main className="page">
        <section className="page-intro" aria-labelledby="page-title">
          <div className="page-intro__copy">
            <p className="eyebrow">Arm-slot adjusted analytics</p>
            <h1 id="page-title">Pitcher Rankings</h1>
            <p className="page-lede">
              Find the four-seam fastballs that move most differently from other
              pitchers with a similar arm slot.
            </p>
          </div>

          <dl className="stat-strip">
            <div>
              <dt>Pitchers</dt>
              <dd>{pitcherCount ?? '—'}</dd>
            </div>
            <div>
              <dt>Pitch type</dt>
              <dd>Four-seam</dd>
            </div>
            <div>
              <dt>Ranked by</dt>
              <dd>Cut</dd>
            </div>
          </dl>
        </section>

        {outliers.status === 'loading' && <LoadingState />}
        {outliers.status === 'error' && (
          <ErrorState message={outliers.message} onRetry={outliers.reload} />
        )}
        {outliers.status === 'ready' && (
          <PitcherTable
            results={rankedResults}
            selectedPitcherName={selected?.pitcherName ?? null}
            onSelect={setSelected}
          />
        )}
      </main>

      <footer className="site-footer">
        <p>
          {isUsingSampleData
            ? 'Demo dataset generated from 2026 Baseball Savant Statcast four-seam fastballs.'
            : 'Connected to the Supinators analytics API.'}
        </p>
        <p>
          Cut = same-hand, same-slot average horizontal break minus actual break;
          positive means more cut than peers.
        </p>
      </footer>

      <Suspense fallback={null}>
        <MovementDialog result={selected} onClose={() => setSelected(null)} />
      </Suspense>
    </div>
  )
}

export default App
