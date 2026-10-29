/**
 * Minimal structured logger. One JSON object per line on stdout/stderr, which is
 * what Lambda forwards to CloudWatch Logs. No dependencies and no request bodies
 * or pitch rows are logged.
 *
 * `LOG_LEVEL` controls verbosity: debug | info | warn | error (default info).
 */
export type LogFields = Record<string, unknown>

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

function configuredLevel(): number {
  const value = (process.env.LOG_LEVEL ?? 'info').toLowerCase()
  return LEVEL_WEIGHT[value as LogLevel] ?? LEVEL_WEIGHT.info
}

function emit(level: LogLevel, message: string, fields: LogFields | undefined): void {
  if (LEVEL_WEIGHT[level] < configuredLevel()) return

  // Fields come first so a stray `level`/`message` field cannot spoof the entry.
  const entry = JSON.stringify({
    service: 'supinators-api',
    ...fields,
    timestamp: new Date().toISOString(),
    level,
    message,
  })

  // Lambda captures both streams; keeping warnings/errors on stderr makes them
  // easy to separate with `aws logs filter-log-events`.
  if (level === 'warn' || level === 'error') {
    process.stderr.write(`${entry}\n`)
  } else {
    process.stdout.write(`${entry}\n`)
  }
}

export const logger: Logger = {
  debug: (message, fields) => emit('debug', message, fields),
  info: (message, fields) => emit('info', message, fields),
  warn: (message, fields) => emit('warn', message, fields),
  error: (message, fields) => emit('error', message, fields),
}

/** Error objects serialize to `{}` with JSON.stringify, so expand them explicitly. */
export function serializeError(error: unknown): LogFields {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      errorStack: error.stack,
      errorCause:
        error.cause === undefined ? undefined : String(error.cause),
    }
  }

  return { errorMessage: String(error) }
}
