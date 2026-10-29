/**
 * Data access for the handler. For now the CSV comes from disk (the repo's
 * sample export); Phase 2 of backend/README.md swaps `loadCsv` for S3 GetObject
 * without touching the handler or scoring engine.
 *
 * Both the raw text and the computed results are memoized at module scope so a
 * warm Lambda container pays the parse/score cost only once.
 */
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { logger, serializeError } from './logging.ts'
import { computeOutliers } from './scoring.ts'
import type { OutlierResult } from './types.ts'

const DEFAULT_CSV_URL = new URL(
  '../../sample-data/four-seam-2026.csv',
  import.meta.url,
)

let csvPromise: Promise<string> | undefined
let scored: { text: string; results: OutlierResult[] } | undefined

function elapsedMs(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 100) / 100
}

/**
 * Path override for local experiments: `STATCAST_CSV=/path/to/file.csv`.
 * Unset, it reads `sample-data/four-seam-2026.csv` from the repository.
 */
function csvLocation(): string | URL {
  const override = process.env.STATCAST_CSV
  return override && override.length > 0 ? override : DEFAULT_CSV_URL
}

export async function loadCsv(): Promise<string> {
  if (csvPromise === undefined) {
    const location = csvLocation()
    const source = String(location)
    const startedAt = performance.now()

    csvPromise = readFile(location, 'utf8')
      .then((text) => {
        logger.info('statcast.csv.loaded', {
          source,
          bytes: text.length,
          durationMs: elapsedMs(startedAt),
        })
        return text
      })
      .catch((error: unknown) => {
        // Clear the cache so the next request retries instead of caching a failure.
        csvPromise = undefined
        logger.error('statcast.csv.load_failed', {
          source,
          ...serializeError(error),
        })
        throw new Error(
          `Unable to read Statcast CSV at ${source}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      })
  }

  return csvPromise
}

export async function loadOutliers(): Promise<OutlierResult[]> {
  const text = await loadCsv()

  if (scored?.text === text) {
    logger.debug('outliers.cache_hit', { pitcherCount: scored.results.length })
    return scored.results
  }

  const startedAt = performance.now()
  const results = computeOutliers(text)
  scored = { text, results }

  logger.info('outliers.computed', {
    pitcherCount: results.length,
    csvBytes: text.length,
    durationMs: elapsedMs(startedAt),
  })

  return results
}
