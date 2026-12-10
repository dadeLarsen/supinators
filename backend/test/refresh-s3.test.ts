import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { after, test } from 'node:test'

const sampleCsv = await readFile(
  new URL('../../sample-data/four-seam-2026.csv', import.meta.url),
  'utf8',
)

let received:
  | {
      method: string | undefined
      url: string | undefined
      body: string
      contentType: string | undefined
      cacheControl: string | undefined
    }
  | undefined

// Minimal S3 stand-in for PutObject. The SDK uses path-style addressing for a
// custom endpoint, and AWS_ENDPOINT_URL_S3 keeps the test off real AWS.
const server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', (chunk: Buffer) => chunks.push(chunk))
  request.on('end', () => {
    received = {
      method: request.method,
      url: request.url,
      body: Buffer.concat(chunks).toString('utf8'),
      contentType: request.headers['content-type'],
      cacheControl: request.headers['cache-control'],
    }
    response.writeHead(200, { etag: '"mock-etag"' })
    response.end()
  })
})

await new Promise<void>((resolve) => {
  server.listen(0, '127.0.0.1', resolve)
})

after(() => {
  server.close()
})

const address = server.address()
assert.ok(address !== null && typeof address !== 'string')

process.env.AWS_REGION = 'us-east-1'
process.env.AWS_ACCESS_KEY_ID = 'test'
process.env.AWS_SECRET_ACCESS_KEY = 'test'
process.env.AWS_EC2_METADATA_DISABLED = 'true'
process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${address.port}`
process.env.STATCAST_BUCKET = 'test-bucket'
process.env.STATCAST_KEY = 'raw/statcast/test.csv'
process.env.STATCAST_SEASON = '2026'

const { createRefreshHandler } = await import('../src/refresh-handler.ts')

test('refresh handler uploads the validated CSV through the S3 client', async () => {
  const handler = createRefreshHandler({
    fetchStatcast: async () => ({
      csv: sampleCsv,
      rightCount: 1177,
      leftCount: 409,
      totalCount: 1586,
    }),
  })

  const result = await handler({})

  assert.equal(result.scoredCount, 775)
  assert.equal(result.bucket, 'test-bucket')
  assert.equal(result.key, 'raw/statcast/test.csv')
  assert.ok(received !== undefined)
  assert.equal(received.method, 'PUT')
  assert.match(received.url ?? '', /\/test-bucket\/raw\/statcast\/test\.csv/)
  assert.equal(received.body, sampleCsv)
  assert.match(received.contentType ?? '', /^text\/csv/)
  assert.equal(received.cacheControl, 'no-store')
})
