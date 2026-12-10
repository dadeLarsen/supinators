import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHandler } from '../src/handler.ts'
import type { LogFields, Logger } from '../src/logging.ts'
import type { OutlierResult } from '../src/types.ts'

const sample: OutlierResult[] = [
  {
    pitcherName: 'Nance, Tommy',
    pitchingHand: 'R',
    armSlotCategory: 'High 3/4 Slot',
    actualMovement: { horizBreak: 15, inducedVertBreak: 11.16 },
    slotAverageMovement: { horizBreak: 5.532, inducedVertBreak: 16.7378 },
    supinationScore: 4.25,
    deviationScore: 16.8513,
    mlAnomalyScore: 0.5335,
  },
]

const allowedOrigin = 'http://localhost:5173'

interface LogEntry {
  level: string
  message: string
  fields: LogFields
}

function makeLogger(): { logger: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = []
  const push = (level: string) => (message: string, fields: LogFields = {}) => {
    entries.push({ level, message, fields })
  }

  return {
    entries,
    logger: {
      debug: push('debug'),
      info: push('info'),
      warn: push('warn'),
      error: push('error'),
    },
  }
}

function makeHandler(
  load: () => Promise<OutlierResult[]> = async () => sample,
  log = makeLogger(),
) {
  const handler = createHandler({
    loadOutliers: load,
    allowedOrigins: [allowedOrigin],
    logger: log.logger,
    now: () => 100,
  })

  return { handler, entries: log.entries }
}

test('GET /outliers returns the contract as a top-level array', async () => {
  const { handler, entries } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    requestContext: { http: { method: 'GET' }, requestId: 'req-1' },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'application/json')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(response.body), sample)

  const requestLog = entries.find((entry) => entry.message === 'http.request')
  assert.equal(requestLog?.level, 'info')
  assert.equal(requestLog?.fields.statusCode, 200)
  assert.equal(requestLog?.fields.method, 'GET')
  assert.equal(requestLog?.fields.path, '/outliers')
  assert.equal(requestLog?.fields.requestId, 'req-1')
  assert.equal(requestLog?.fields.durationMs, 0)
})

test('named-stage paths still match because the stage prefix is allowed', async () => {
  const { handler } = makeHandler()

  const response = await handler({
    rawPath: '/prod/outliers',
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 200)
})

test('?hand=L filters results to left-handed pitchers', async () => {
  const lefty: OutlierResult = {
    ...sample[0],
    pitcherName: 'Sale, Chris',
    pitchingHand: 'L',
  }
  const { handler } = makeHandler(async () => [...sample, lefty])

  const response = await handler({
    rawPath: '/outliers',
    rawQueryString: 'hand=L',
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(JSON.parse(response.body), [lefty])
})

test('parsed queryStringParameters also filters by hand and logs it', async () => {
  const { handler, entries } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    queryStringParameters: { hand: 'r' },
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(JSON.parse(response.body), sample)

  const requestLog = entries.find((entry) => entry.message === 'http.request')
  assert.equal(requestLog?.fields.hand, 'R')
})

test('an invalid hand filter returns 400', async () => {
  const { handler } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    rawQueryString: 'hand=X',
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 400)
  assert.match(String(JSON.parse(response.body).message), /hand=R/)
})

test('CORS echoes an allowed origin', async () => {
  const { handler, entries } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    headers: { origin: allowedOrigin },
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.headers['access-control-allow-origin'], allowedOrigin)
  assert.equal(response.headers.vary, 'Origin')

  const requestLog = entries.find((entry) => entry.message === 'http.request')
  assert.equal(requestLog?.fields.originAllowed, true)
})

test('CORS omits the header for an unknown origin', async () => {
  const { handler } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    headers: { origin: 'https://evil.example' },
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], undefined)
})

test('CORS wildcards allow CloudFront origins without a fixed domain', async () => {
  const log = makeLogger()
  const handler = createHandler({
    loadOutliers: async () => sample,
    allowedOrigins: ['http://localhost:5173', 'https://*.cloudfront.net'],
    logger: log.logger,
    now: () => 100,
  })
  const origin = 'https://d111111abcdef8.cloudfront.net'

  const response = await handler({
    rawPath: '/outliers',
    headers: { origin },
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], origin)
})

test('OPTIONS preflight returns 204 with the allowed methods', async () => {
  const { handler } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    headers: {
      origin: allowedOrigin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'accept',
    },
    requestContext: { http: { method: 'OPTIONS' } },
  })

  assert.equal(response.statusCode, 204)
  assert.equal(response.headers['access-control-allow-origin'], allowedOrigin)
  assert.equal(response.headers['access-control-allow-methods'], 'GET,OPTIONS')
  assert.equal(response.headers['access-control-allow-headers'], 'accept')
})

test('non-GET methods return 405 with Allow and log a warning', async () => {
  const { handler, entries } = makeHandler()

  const response = await handler({
    rawPath: '/outliers',
    requestContext: { http: { method: 'POST' } },
  })

  assert.equal(response.statusCode, 405)
  assert.equal(response.headers.allow, 'GET,OPTIONS')

  const requestLog = entries.find((entry) => entry.message === 'http.request')
  assert.equal(requestLog?.level, 'warn')
})

test('unknown paths return 404', async () => {
  const { handler } = makeHandler()

  const response = await handler({
    rawPath: '/health',
    requestContext: { http: { method: 'GET' } },
  })

  assert.equal(response.statusCode, 404)
  assert.deepEqual(JSON.parse(response.body), { message: 'Not found.' })
})

test('loader failures become a sanitized 500 with error details logged', async () => {
  const { handler, entries } = makeHandler(async () => {
    throw new Error('S3 access denied for arn:aws:s3:::secret-bucket')
  })

  const response = await handler(
    {
      rawPath: '/outliers',
      requestContext: { http: { method: 'GET' }, requestId: 'test-request' },
    },
    { awsRequestId: 'aws-request', functionName: 'supinators-api' },
  )

  assert.equal(response.statusCode, 500)
  assert.deepEqual(JSON.parse(response.body), {
    message: 'Unable to compute outliers.',
  })

  const failure = entries.find((entry) => entry.message === 'outliers.compute_failed')
  assert.equal(failure?.level, 'error')
  assert.equal(failure?.fields.requestId, 'test-request')
  assert.equal(failure?.fields.awsRequestId, 'aws-request')
  assert.match(String(failure?.fields.errorMessage), /S3 access denied/)

  const requestLog = entries.find((entry) => entry.message === 'http.request')
  assert.equal(requestLog?.level, 'error')
  assert.equal(requestLog?.fields.statusCode, 500)
})
