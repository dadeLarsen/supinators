import { useMemo, useState } from 'react'
import { CloseIcon, SearchIcon, SortIcon } from './icons'
import { formatInches, formatScore, searchKey } from '../lib/outliers'
import type { RankedOutlier } from '../types'

type SortKey =
  | 'rank'
  | 'pitcherName'
  | 'pitchingHand'
  | 'armSlotCategory'
  | 'supinationScore'
  | 'deviationScore'
  | 'mlAnomalyScore'
type SortDirection = 'asc' | 'desc'

interface SortState {
  key: SortKey
  direction: SortDirection
}

interface Column {
  key: SortKey
  label: string
  className?: string
}

const COLUMNS: Column[] = [
  { key: 'rank', label: 'Rank', className: 'col-rank' },
  { key: 'pitcherName', label: 'Pitcher', className: 'col-pitcher' },
  { key: 'pitchingHand', label: 'Hand', className: 'col-hand' },
  { key: 'armSlotCategory', label: 'Arm Slot', className: 'col-slot' },
  { key: 'supinationScore', label: 'Cut', className: 'col-number' },
  { key: 'deviationScore', label: 'Deviation Score', className: 'col-number' },
  { key: 'mlAnomalyScore', label: 'ML Anomaly Score', className: 'col-number' },
]

const DEFAULT_SORT: SortState = { key: 'supinationScore', direction: 'desc' }

function compareOutliers(a: RankedOutlier, b: RankedOutlier, key: SortKey) {
  switch (key) {
    case 'pitcherName':
      return a.pitcherName.localeCompare(b.pitcherName)
    case 'pitchingHand':
      return a.pitchingHand.localeCompare(b.pitchingHand)
    case 'armSlotCategory':
      return (a.armSlotCategory ?? '').localeCompare(b.armSlotCategory ?? '')
    case 'supinationScore':
      return a.supinationScore - b.supinationScore
    case 'rank':
      return a.rank - b.rank
    case 'deviationScore':
      return a.deviationScore - b.deviationScore
    case 'mlAnomalyScore':
      return a.mlAnomalyScore - b.mlAnomalyScore
  }
}

interface PitcherTableProps {
  results: RankedOutlier[]
  selectedPitcherName: string | null
  onSelect: (result: RankedOutlier) => void
}

export function PitcherTable({
  results,
  selectedPitcherName,
  onSelect,
}: PitcherTableProps) {
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT)
  const [query, setQuery] = useState('')

  const visibleResults = useMemo(() => {
    const term = searchKey(query.trim())
    const filtered = term
      ? results.filter(
          (result) =>
            searchKey(result.pitcherName).includes(term) ||
            searchKey(result.pitchingHand === 'L' ? 'LHP' : 'RHP').includes(term) ||
            searchKey(result.armSlotCategory ?? '').includes(term),
        )
      : results

    const direction = sort.direction === 'asc' ? 1 : -1
    return [...filtered].sort(
      (a, b) => compareOutliers(a, b, sort.key) * direction,
    )
  }, [results, query, sort])

  function handleSort(key: SortKey) {
    setSort((current) => {
      if (current.key === key) {
        return {
          key,
          direction: current.direction === 'asc' ? 'desc' : 'asc',
        }
      }
      const startsAscending =
        key === 'pitcherName' ||
        key === 'pitchingHand' ||
        key === 'armSlotCategory'
      return { key, direction: startsAscending ? 'asc' : 'desc' }
    })
  }

  return (
    <section className="rankings-card" aria-labelledby="rankings-heading">
      <div className="table-toolbar">
        <div className="table-summary">
          <h2 id="rankings-heading" className="table-summary__title">
            {visibleResults.length === results.length
              ? `${results.length} pitchers`
              : `${visibleResults.length} of ${results.length} pitchers`}
          </h2>
          <p className="table-summary__hint">
            Select a pitcher to compare their movement profile.
          </p>
        </div>

        <div className="search-field">
          <SearchIcon className="search-field__icon" />
          <label htmlFor="pitcher-search" className="sr-only">
            Search pitchers by name, throwing hand, or arm slot
          </label>
          <input
            id="pitcher-search"
            type="search"
            className="search-field__input"
            placeholder="Search pitchers, RHP/LHP, or slots"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-field__clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <CloseIcon className="search-field__clear-icon" />
            </button>
          )}
        </div>
      </div>

      <div className="table-scroll">
        <table className="pitcher-table">
          <caption className="sr-only">
            Pitcher outliers ranked by deviation score. Rows can be sorted by
            column and selected to open a movement comparison.
          </caption>
          <thead>
            <tr>
              {COLUMNS.map((column) => {
                const isActive = sort.key === column.key
                const ariaSort = isActive
                  ? sort.direction === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'

                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={column.className}
                    aria-sort={ariaSort}
                  >
                    <button
                      type="button"
                      className="sort-button"
                      onClick={() => handleSort(column.key)}
                    >
                      <span>{column.label}</span>
                      <SortIcon
                        direction={isActive ? sort.direction : 'desc'}
                        active={isActive}
                      />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {visibleResults.map((result) => {
              const isSelected = selectedPitcherName === result.pitcherName
              return (
                <tr
                  key={result.pitcherName}
                  className={isSelected ? 'is-selected' : undefined}
                  tabIndex={0}
                  aria-label={`Compare ${result.pitcherName}'s fastball movement`}
                  onClick={() => onSelect(result)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelect(result)
                    }
                  }}
                >
                  <td className="col-rank">
                    <span
                      className={`rank-badge${
                        result.rank <= 3 ? ' rank-badge--top' : ''
                      }`}
                    >
                      {result.rank}
                    </span>
                  </td>
                  <td className="col-pitcher">
                    <span className="pitcher-name">{result.pitcherName}</span>
                  </td>
                  <td className="col-hand">
                    <span className="hand-pill">
                      {result.pitchingHand === 'L' ? 'LHP' : 'RHP'}
                    </span>
                  </td>
                  <td className="col-slot">
                    <span className="slot-pill">
                      {result.armSlotCategory ?? 'Unknown'}
                    </span>
                  </td>
                  <td
                    className={`col-number col-cut${
                      result.supinationScore > 0 ? ' col-cut--positive' : ''
                    }`}
                  >
                    {formatInches(result.supinationScore)}
                  </td>
                  <td className="col-number">
                    {formatScore(result.deviationScore)}
                  </td>
                  <td className="col-number">
                    {formatScore(result.mlAnomalyScore)}
                  </td>
                </tr>
              )
            })}
            {visibleResults.length === 0 && (
              <tr>
                <td className="empty-cell" colSpan={COLUMNS.length}>
                  {results.length === 0
                    ? 'No pitcher rankings available.'
                    : `No pitchers match “${query.trim()}”.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
