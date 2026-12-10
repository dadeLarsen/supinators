/**
 * Refreshes the local CSV from Baseball Savant's four-seam pitcher leaderboard.
 *
 * The scheduled Lambda (`backend/src/refresh-handler.ts`) uses the same shared
 * fetcher and writes straight to S3. This script is the offline/local helper:
 * it writes a CSV to disk so `sample-data/four-seam-2026.csv` and the demo
 * fixture can be regenerated.
 *
 * Usage:
 *   node scripts/refresh-statcast.mjs [season] [outputPath]
 *   npm --prefix backend run refresh:data
 */
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchStatcastCsv } from '../backend/src/statcast.ts'

const here = dirname(fileURLToPath(import.meta.url))
const season = process.argv[2] ?? '2026'
const outputPath = resolve(
  process.argv[3] ?? resolve(here, '../sample-data/four-seam-2026.csv'),
)

const { csv, rightCount, leftCount, totalCount } = await fetchStatcastCsv(season)

writeFileSync(outputPath, csv, 'utf8')

console.log(
  `Wrote ${totalCount} pitchers (${rightCount} RHP, ${leftCount} LHP) to ${outputPath}`,
)
