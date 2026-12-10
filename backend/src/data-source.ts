/**
 * Data access for the handler.
 *
 * - In Lambda (deployed by SAM) the CSV is read from S3 using
 *   `STATCAST_BUCKET` and `STATCAST_KEY`.
 * - Locally and in tests, with no bucket configured, it reads
 *   `sample-data/four-seam-2026.csv` from the repository (override with
 *   `STATCAST_CSV`).
 *
 * Nothing is memoized: every request re-reads the CSV and recomputes the
 * scores, so uploading a new Statcast file is visible on the next request.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { logger, serializeError } from './logging.ts'
import { computeOutliers } from './scoring.ts'
import type { OutlierResult } from './types.ts'

const CSV_FILENAME = 'four-seam-2026.csv'
const DEFAULT_S3_KEY = `raw/statcast/${CSV_FILENAME}`

const s3 = new S3Client({})

interface S3Location {
  bucket: string
  key: string
}

function elapsedMs(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 100) / 100
}

/**
 * The bundled Lambda has no repository checkout, so this fallback only matters
 * for local dev and tests. Try the common working directories rather than using
 * `import.meta.url`, which esbuild's CommonJS output cannot evaluate.
 */
function defaultCsvPath(): string {
  const candidates = [
    // `scripts/build-local.sh` copies the CSV next to the bundle so SAM local
    // can find it inside /var/task without extra environment variables.
    resolve(process.cwd(), CSV_FILENAME),
    resolve(process.cwd(), 'sample-data', CSV_FILENAME),
    resolve(process.cwd(), '..', 'sample-data', CSV_FILENAME),
    resolve(process.cwd(), '..', '..', 'sample-data', CSV_FILENAME),
  ]

  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]
}

function csvLocation(): string {
  const override = process.env.STATCAST_CSV
  return override && override.length > 0 ? override : defaultCsvPath()
}

function s3Location(): S3Location | undefined {
  const bucket = process.env.STATCAST_BUCKET
  if (bucket === undefined || bucket.length === 0) return undefined

  return {
    bucket,
    key: process.env.STATCAST_KEY ?? DEFAULT_S3_KEY,
  }
}

async function readCsvFromS3(location: S3Location): Promise<string> {
  const response = await s3.send(
    new GetObjectCommand({ Bucket: location.bucket, Key: location.key }),
  )

  if (response.Body === undefined) {
    throw new Error('S3 returned an empty body.')
  }

  return response.Body.transformToString('utf-8')
}

export async function loadCsv(): Promise<string> {
  const target = s3Location()
  const source = target ? `s3://${target.bucket}/${target.key}` : csvLocation()
  const startedAt = performance.now()

  const read = target ? readCsvFromS3(target) : readFile(source, 'utf8')

  try {
    const text = await read
    logger.info('statcast.csv.loaded', {
      source,
      bytes: text.length,
      durationMs: elapsedMs(startedAt),
    })
    return text
  } catch (error: unknown) {
    logger.error('statcast.csv.load_failed', {
      source,
      ...serializeError(error),
    })
    throw new Error(
      `Unable to read Statcast CSV from ${source}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

export async function loadOutliers(): Promise<OutlierResult[]> {
  const startedAt = performance.now()
  const text = await loadCsv()
  const results = computeOutliers(text)

  logger.info('outliers.computed', {
    pitcherCount: results.length,
    csvBytes: text.length,
    durationMs: elapsedMs(startedAt),
  })

  return results
}
