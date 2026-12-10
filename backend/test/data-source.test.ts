import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { after, test } from 'node:test'

const csvUrl = new URL('../../sample-data/four-seam-2026.csv', import.meta.url)
const csv = await readFile(csvUrl, 'utf8')

let requestedUrl = ''
let requestCount = 0

// A tiny S3 stand-in: GetObject returns the sample CSV for any key. The SDK
// uses path-style addressing for this IP endpoint, and AWS_ENDPOINT_URL_S3
// keeps the test off the real AWS S3 endpoint.
const server = createServer((request, response) => {
  requestCount += 1
  requestedUrl = `${request.method} ${request.url}`
  response.writeHead(200, { 'content-type': 'text/csv', etag: '"mock-etag"' })
  response.end(csv)
})

await new Promise<void>((resolve) => {
  server.listen(0, '127.0.0.1', resolve)
})

const address = server.address()
assert.ok(address !== null && typeof address !== 'string')

process.env.AWS_REGION = 'us-east-1'
process.env.AWS_ACCESS_KEY_ID = 'test'
process.env.AWS_SECRET_ACCESS_KEY = 'test'
process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${address.port}`
process.env.STATCAST_BUCKET = 'statcast-test'
process.env.STATCAST_KEY = 'raw/statcast/test.csv'

// Import after the environment is set: data-source builds its S3 client at
// module scope.
const { loadCsv } = await import('../src/data-source.ts')

after(() => {
  server.close()
  delete process.env.AWS_ENDPOINT_URL_S3
  delete process.env.STATCAST_BUCKET
  delete process.env.STATCAST_KEY
})

test('loadCsv reads STATCAST_BUCKET and STATCAST_KEY from S3', async () => {
  const text = await loadCsv()

  assert.equal(text, csv)
  assert.equal(requestedUrl, 'GET /statcast-test/raw/statcast/test.csv?x-id=GetObject')
})

test('loadCsv re-reads S3 on every call so new pitches appear immediately', async () => {
  const before = requestCount

  await loadCsv()
  await loadCsv()

  assert.equal(requestCount, before + 2)
})
