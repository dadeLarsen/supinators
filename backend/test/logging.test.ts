import assert from 'node:assert/strict'
import { test } from 'node:test'
import { logger, serializeError } from '../src/logging.ts'

function captureStdout(run: () => void): string[] {
  const stream = process.stdout as unknown as { write: (chunk: string) => boolean }
  const original = stream.write
  const lines: string[] = []

  stream.write = (chunk: string) => {
    lines.push(chunk)
    return true
  }

  try {
    run()
  } finally {
    stream.write = original
  }

  return lines
}

function captureStderr(run: () => void): string[] {
  const stream = process.stderr as unknown as { write: (chunk: string) => boolean }
  const original = stream.write
  const lines: string[] = []

  stream.write = (chunk: string) => {
    lines.push(chunk)
    return true
  }

  try {
    run()
  } finally {
    stream.write = original
  }

  return lines
}

test('info writes one JSON line with service, timestamp, and fields', () => {
  delete process.env.LOG_LEVEL

  const lines = captureStdout(() => logger.info('test.event', { answer: 42 }))
  assert.equal(lines.length, 1)
  assert.ok(lines[0].endsWith('\n'))

  const entry = JSON.parse(lines[0])
  assert.equal(entry.service, 'supinators-api')
  assert.equal(entry.level, 'info')
  assert.equal(entry.message, 'test.event')
  assert.equal(entry.answer, 42)
  assert.ok(!Number.isNaN(Date.parse(entry.timestamp)))
})

test('LOG_LEVEL filters lower levels and sends warnings to stderr', () => {
  process.env.LOG_LEVEL = 'warn'

  try {
    const stdout = captureStdout(() => logger.info('test.hidden'))
    const stderr = captureStderr(() => logger.warn('test.visible', { code: 'W1' }))

    assert.deepEqual(stdout, [])
    assert.equal(stderr.length, 1)
    assert.equal(JSON.parse(stderr[0]).level, 'warn')
    assert.equal(JSON.parse(stderr[0]).code, 'W1')
  } finally {
    delete process.env.LOG_LEVEL
  }
})

test('caller fields cannot spoof the level or message', () => {
  delete process.env.LOG_LEVEL

  const lines = captureStdout(() =>
    logger.info('real.message', { level: 'error', message: 'fake.message' }),
  )

  const entry = JSON.parse(lines[0])
  assert.equal(entry.level, 'info')
  assert.equal(entry.message, 'real.message')
})

test('serializeError expands Error instances with their stack', () => {
  const cause = new Error('root cause')
  const error = new Error('boom', { cause })

  const fields = serializeError(error)
  assert.equal(fields.errorName, 'Error')
  assert.equal(fields.errorMessage, 'boom')
  assert.match(String(fields.errorStack), /boom/)
  assert.equal(fields.errorCause, 'Error: root cause')

  assert.deepEqual(serializeError('plain failure'), {
    errorMessage: 'plain failure',
  })
})
