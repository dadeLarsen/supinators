import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createRefreshHandler } from '../src/refresh-handler.ts'
import type { StatcastCsv } from '../src/statcast.ts'

const sampleCsv = await readFile(
  new URL('../../sample-data/four-seam-2026.csv', import.meta.url),
  'utf8',
)

function useEnv(values: Record<string, string>): () => void {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    process.env[key] = value
  }

  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

test('refresh handler validates the CSV and writes it to S3', async () => {
  const restoreEnv = useEnv({
    STATCAST_BUCKET: 'test-bucket',
    STATCAST_KEY: 'raw/statcast/test.csv',
    STATCAST_SEASON: '2026',
  })
  const puts: Array<{ bucket: string; key: string; body: string }> = []

  try {
    const handler = createRefreshHandler({
      fetchStatcast: async (): Promise<StatcastCsv> => ({
        csv: sampleCsv,
        rightCount: 1177,
        leftCount: 409,
        totalCount: 1586,
      }),
      putObject: async (location) => {
        puts.push(location)
      },
    })

    const result = await handler({})

    assert.equal(result.season, '2026')
    assert.equal(result.bucket, 'test-bucket')
    assert.equal(result.key, 'raw/statcast/test.csv')
    assert.equal(result.totalCount, 1586)
    assert.equal(result.scoredCount, 775)
    assert.equal(result.bytes, sampleCsv.length)
    assert.equal(puts.length, 1)
    assert.deepEqual(puts[0], {
      bucket: 'test-bucket',
      key: 'raw/statcast/test.csv',
      body: sampleCsv,
    })
  } finally {
    restoreEnv()
  }
})

test('refresh handler does not overwrite S3 when the CSV is invalid', async () => {
  const restoreEnv = useEnv({
    STATCAST_BUCKET: 'test-bucket',
    STATCAST_KEY: 'raw/statcast/test.csv',
  })
  const puts: unknown[] = []

  try {
    const handler = createRefreshHandler({
      fetchStatcast: async (): Promise<StatcastCsv> => ({
        csv: 'bad,csv\n1,2\n',
        rightCount: 1,
        leftCount: 0,
        totalCount: 1,
      }),
      putObject: async (location) => {
        puts.push(location)
      },
    })

    await assert.rejects(handler({}), /Missing required column/)
    assert.equal(puts.length, 0)
  } finally {
    restoreEnv()
  }
})

test('refresh handler refuses to run without a destination bucket', async () => {
  const restoreEnv = useEnv({
    STATCAST_BUCKET: '',
    STATCAST_KEY: 'raw/statcast/test.csv',
  })

  try {
    const handler = createRefreshHandler({
      fetchStatcast: async () => {
        throw new Error('fetch should not run')
      },
      putObject: async () => {},
    })

    await assert.rejects(handler({}), /STATCAST_BUCKET is not set/)
  } finally {
    restoreEnv()
  }
})
