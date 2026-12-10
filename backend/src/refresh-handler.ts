/**
 * Scheduled ingestion Lambda.
 *
 * Downloads the four-seam leaderboard from Baseball Savant, validates that the
 * result still scores, then overwrites the Statcast CSV object in S3. The API
 * Lambda reads that object on every request, so the next visitor sees the new
 * data without a redeploy.
 *
 * Triggered by the EventBridge schedule in `template.yaml`; invoke it by hand
 * with `make refresh` (or `aws lambda invoke`) after a deploy.
 */
import { performance } from 'node:perf_hooks'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { logger, serializeError } from './logging.ts'
import { computeOutliers } from './scoring.ts'
import { fetchStatcastCsv, type StatcastCsv } from './statcast.ts'

const DEFAULT_KEY = 'raw/statcast/four-seam-2026.csv'
const s3 = new S3Client({})

export interface RefreshEvent {
  /** Optional override, e.g. `{"season":"2025"}` for a manual backfill. */
  season?: string | number
}

export interface RefreshResult {
  season: string
  bucket: string
  key: string
  rightCount: number
  leftCount: number
  totalCount: number
  scoredCount: number
  bytes: number
  durationMs: number
}

interface RefreshDeps {
  fetchStatcast: (season: string) => Promise<StatcastCsv>
  putObject: (location: {
    bucket: string
    key: string
    body: string
  }) => Promise<void>
  score: (csv: string) => readonly unknown[]
}

async function putCsvToS3(location: {
  bucket: string
  key: string
  body: string
}): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: location.bucket,
      Key: location.key,
      Body: location.body,
      ContentType: 'text/csv; charset=utf-8',
      CacheControl: 'no-store',
    }),
  )
}

export function createRefreshHandler(overrides: Partial<RefreshDeps> = {}) {
  const fetchStatcast =
    overrides.fetchStatcast ?? ((season: string) => fetchStatcastCsv(season))
  const putObject = overrides.putObject ?? putCsvToS3
  const score = overrides.score ?? ((csv: string) => computeOutliers(csv))

  return async function handler(event: RefreshEvent = {}): Promise<RefreshResult> {
    const startedAt = performance.now()
    const season = String(
      event.season ?? process.env.STATCAST_SEASON ?? new Date().getUTCFullYear(),
    )
    const bucket = process.env.STATCAST_BUCKET
    const key = process.env.STATCAST_KEY ?? DEFAULT_KEY

    if (bucket === undefined || bucket.length === 0) {
      const error = new Error(
        'STATCAST_BUCKET is not set; cannot write the refreshed CSV.',
      )
      logger.error('statcast.refresh_failed', {
        season,
        ...serializeError(error),
      })
      throw error
    }

    try {
      const data = await fetchStatcast(season)

      // Validate before overwriting the live object: a Savant error page or a
      // truncated download must not replace the CSV the API is serving.
      const results = score(data.csv)
      if (results.length === 0) {
        throw new Error('Refreshed CSV produced no scored pitchers.')
      }

      await putObject({ bucket, key, body: data.csv })

      const result: RefreshResult = {
        season,
        bucket,
        key,
        rightCount: data.rightCount,
        leftCount: data.leftCount,
        totalCount: data.totalCount,
        scoredCount: results.length,
        bytes: data.csv.length,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      }

      logger.info('statcast.refreshed', { ...result })
      return result
    } catch (error: unknown) {
      logger.error('statcast.refresh_failed', {
        season,
        bucket,
        key,
        ...serializeError(error),
      })
      throw error
    }
  }
}

export const handler = createRefreshHandler()
