/**
 * Refreshes the demo CSV from Baseball Savant's four-seam pitcher leaderboard.
 *
 * The previous export was filtered to right-handers, which is why the demo had
 * no lefties to compare. `pitcher_throws` is the URL parameter that controls
 * this filter; we fetch R and L separately and tag every row with `p_throws`
 * so the scoring engine can build handedness-specific peer groups.
 *
 * Usage:
 *   node scripts/refresh-statcast.mjs [season] [outputPath]
 *   npm run refresh:data --prefix backend
 */
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const season = process.argv[2] ?? '2026'
const outputPath = resolve(
  process.argv[3] ?? resolve(here, '../sample-data/four-seam-2026.csv'),
)

/** Field prefix up to and including the second comma (player_id). */
const PREFIX = /^((?:"(?:[^"]|"")*"|[^,]*),(?:"(?:[^"]|"")*"|[^,]*),)/

function leaderboardUrl(hand) {
  const params = new URLSearchParams({
    all: 'false',
    hfPT: 'FF',
    hfSea: `${season}|`,
    player_type: 'pitcher',
    gameType: 'R',
    pitcher_throws: hand,
  })

  return `https://baseballsavant.mlb.com/statcast_search/csv?${params}`
}

async function fetchLeaderboard(hand) {
  const url = leaderboardUrl(hand)
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Savant returned ${response.status} for ${hand}: ${url}`)
  }
  return response.text()
}

function tagRows(csv, hand) {
  const bom = csv.startsWith('\uFEFF') ? '\uFEFF' : ''
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.length > 0)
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

function pitchCount(row) {
  const match = /^"?(\d+)"?/.exec(row)
  return match === null ? 0 : Number(match[1])
}

const [right, left] = await Promise.all([
  fetchLeaderboard('R').then((csv) => tagRows(csv, 'R')),
  fetchLeaderboard('L').then((csv) => tagRows(csv, 'L')),
])

const rows = [...right.rows, ...left.rows].sort(
  (a, b) => pitchCount(b) - pitchCount(a) || a.localeCompare(b),
)

writeFileSync(outputPath, `\uFEFF${right.header}\n${rows.join('\n')}\n`, 'utf8')

console.log(
  `Wrote ${rows.length} pitchers (${right.rows.length} RHP, ${left.rows.length} LHP) to ${outputPath}`,
)
