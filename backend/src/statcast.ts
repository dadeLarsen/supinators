/**
 * Baseball Savant four-seam leaderboard ingestion.
 *
 * Shared by the scheduled refresh Lambda (`src/refresh-handler.ts`) and the
 * local `scripts/refresh-statcast.mjs` helper so both produce exactly the same
 * CSV. Savant exposes the leaderboard as CSV; we fetch right- and left-handers
 * separately and insert a `p_throws` column because the scoring engine groups
 * peers by throwing hand.
 */
import type { PitchingHand } from './types.ts'

const SAVANT_URL = 'https://baseballsavant.mlb.com/statcast_search/csv'

/** Field prefix up to and including the second comma (player_id). */
const PREFIX = /^((?:"(?:[^"]|"")*"|[^,]*),(?:"(?:[^"]|"")*"|[^,]*),)/

export interface FetchResponse {
  ok: boolean
  status: number
  text(): Promise<string>
}

/** Minimal fetch shape so tests can run offline. */
export type FetchLike = (url: string) => Promise<FetchResponse>

export interface StatcastCsv {
  csv: string
  rightCount: number
  leftCount: number
  totalCount: number
}

export function leaderboardUrl(hand: PitchingHand, season: string): string {
  const params = new URLSearchParams({
    all: 'false',
    hfPT: 'FF',
    hfSea: `${season}|`,
    player_type: 'pitcher',
    gameType: 'R',
    pitcher_throws: hand,
  })

  return `${SAVANT_URL}?${params}`
}

function tagRows(
  csv: string,
  hand: PitchingHand,
): { header: string; rows: string[] } {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
  const [header, ...rows] = lines

  if (header === undefined || !header.includes('"player_name"')) {
    throw new Error(`Unexpected CSV header for ${hand}: ${header ?? '(empty)'}`)
  }

  const prefix = PREFIX.exec(header)?.[1]
  if (prefix === undefined) {
    throw new Error(`Unable to locate player_id column for ${hand}`)
  }

  const taggedHeader = `${prefix}"p_throws",${header.slice(prefix.length)}`
  const taggedRows = rows.map((row) => {
    const rowPrefix = PREFIX.exec(row)?.[1]
    if (rowPrefix === undefined) {
      throw new Error(`Malformed row for ${hand}: ${row.slice(0, 80)}`)
    }
    return `${rowPrefix}"${hand}",${row.slice(rowPrefix.length)}`
  })

  return { header: taggedHeader, rows: taggedRows }
}

function pitchCount(row: string): number {
  const match = /^"?(\d+)"?/.exec(row)
  return match === null ? 0 : Number(match[1])
}

async function fetchLeaderboard(
  hand: PitchingHand,
  season: string,
  fetchImpl: FetchLike,
): Promise<{ header: string; rows: string[] }> {
  const url = leaderboardUrl(hand, season)
  const response = await fetchImpl(url)
  if (!response.ok) {
    throw new Error(`Savant returned ${response.status} for ${hand}: ${url}`)
  }

  return tagRows(await response.text(), hand)
}

/**
 * Downloads both handedness leaderboards and returns the combined CSV plus
 * row counts. The output matches the format `computeOutliers` expects.
 */
export async function fetchStatcastCsv(
  season: string,
  fetchImpl: FetchLike = (url) => fetch(url),
): Promise<StatcastCsv> {
  const [right, left] = await Promise.all([
    fetchLeaderboard('R', season, fetchImpl),
    fetchLeaderboard('L', season, fetchImpl),
  ])

  const rows = [...right.rows, ...left.rows].sort(
    (a, b) => pitchCount(b) - pitchCount(a) || a.localeCompare(b),
  )

  return {
    csv: `\uFEFF${right.header}\n${rows.join('\n')}\n`,
    rightCount: right.rows.length,
    leftCount: left.rows.length,
    totalCount: rows.length,
  }
}
