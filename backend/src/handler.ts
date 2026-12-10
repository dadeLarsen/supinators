/**
 * `GET /outliers` Lambda handler for API Gateway HTTP API (payload v2.0) and
 * Lambda Function URLs, which share the same event shape.
 *
 * The frontend calls `${VITE_API_BASE_URL}/outliers` and expects a top-level
 * JSON array of OutlierResult objects.
 */
import { performance } from 'node:perf_hooks'
import { loadOutliers } from './data-source.ts'
import {
  logger,
  serializeError,
  type Logger,
  type LogFields,
  type LogLevel,
} from './logging.ts'
import type { OutlierResult, PitchingHand } from './types.ts'

interface ApiEvent {
  rawPath?: string
  path?: string
  rawQueryString?: string
  queryStringParameters?: Record<string, string | undefined>
  headers?: Record<string, string | undefined>
  requestContext?: {
    requestId?: string
    http?: { method?: string; sourceIp?: string }
  }
}

interface ApiResponse {
  statusCode: number
  headers: Record<string, string>
  body: string
}

/** Subset of the Lambda context object we use; avoids the @types/aws-lambda dependency. */
export interface LambdaContext {
  awsRequestId?: string
  functionName?: string
  functionVersion?: string
}

const DEFAULT_ORIGINS = ['http://localhost:5173']

export interface HandlerOptions {
  loadOutliers: () => Promise<OutlierResult[]>
  /** Browser origins allowed by CORS. Defaults to `ALLOWED_ORIGINS`, then localhost:5173. */
  allowedOrigins?: string[]
  /** Override for tests; defaults to the JSON logger. */
  logger?: Logger
  /** Clock used for `durationMs`; defaults to `performance.now`. */
  now?: () => number
}

function parseOrigins(value: string | undefined): string[] {
  if (value === undefined) return DEFAULT_ORIGINS

  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0)

  return origins.length > 0 ? origins : DEFAULT_ORIGINS
}

/**
 * Supports exact origins and `*` wildcards, so the deployed stack can allow
 * every CloudFront domain (`https://*.cloudfront.net`) without knowing the
 * generated distribution hostname at template time.
 */
function originMatches(origin: string, allowedOrigin: string): boolean {
  if (allowedOrigin === origin) return true
  if (!allowedOrigin.includes('*')) return false

  const pattern = allowedOrigin
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')

  return new RegExp(`^${pattern}$`).test(origin)
}

function requestMethod(event: ApiEvent): string {
  return (event.requestContext?.http?.method ?? 'GET').toUpperCase()
}

function requestPath(event: ApiEvent): string {
  return event.rawPath ?? event.path ?? '/'
}

/**
 * API Gateway sends the stage prefix in `rawPath` for named stages
 * (e.g. `/prod/outliers`), so match the suffix rather than the exact path.
 */
function isOutliersPath(path: string): boolean {
  return path === '/outliers' || path.endsWith('/outliers')
}

function header(event: ApiEvent, name: string): string | undefined {
  const headers = event.headers ?? {}
  const match = Object.keys(headers).find(
    (key) => key.toLowerCase() === name.toLowerCase(),
  )
  return match === undefined ? undefined : headers[match]
}

/**
 * `?hand=R` / `?hand=L` narrows the response to one throwing hand. API Gateway
 * v2 sends `rawQueryString`; Function URLs and tests may use the parsed map.
 */
function requestedHand(event: ApiEvent): PitchingHand | undefined | 'invalid' {
  const fromMap = event.queryStringParameters?.hand
  const raw =
    fromMap ??
    new URLSearchParams(event.rawQueryString ?? '').get('hand') ??
    undefined

  if (raw === undefined) return undefined
  const hand = raw.trim().toUpperCase()
  if (hand === 'R' || hand === 'L') return hand
  return 'invalid'
}

export function createHandler(options: HandlerOptions) {
  const allowedOrigins = options.allowedOrigins ?? parseOrigins(process.env.ALLOWED_ORIGINS)
  const log = options.logger ?? logger
  const now = options.now ?? (() => performance.now())

  return async function handler(
    event: ApiEvent,
    context?: LambdaContext,
  ): Promise<ApiResponse> {
    const startedAt = now()
    const method = requestMethod(event)
    const path = requestPath(event)
    const origin = header(event, 'origin')
    const originAllowed =
      origin !== undefined &&
      allowedOrigins.some((allowedOrigin) => originMatches(origin, allowedOrigin))
    const hand = requestedHand(event)

    const requestFields: LogFields = {
      requestId: event.requestContext?.requestId,
      awsRequestId: context?.awsRequestId,
      functionName: context?.functionName,
      method,
      path,
    }

    if (origin !== undefined) {
      requestFields.origin = origin
      requestFields.originAllowed = originAllowed
    }
    if (hand !== undefined && hand !== 'invalid') {
      requestFields.hand = hand
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      // The CSV is re-read on every request; never let browsers or proxies
      // serve a stale pitcher list.
      'cache-control': 'no-store',
    }

    if (originAllowed) {
      headers['access-control-allow-origin'] = origin
      headers['vary'] = 'Origin'
    }

    const finish = (
      statusCode: number,
      body: string,
      extraHeaders: Record<string, string> = {},
    ): ApiResponse => {
      const durationMs = Math.round((now() - startedAt) * 100) / 100
      const level: LogLevel =
        statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info'

      log[level]('http.request', {
        ...requestFields,
        statusCode,
        durationMs,
      })

      return {
        statusCode,
        headers: { ...headers, ...extraHeaders },
        body,
      }
    }

    if (method === 'OPTIONS') {
      return finish(204, '', {
        'access-control-allow-methods': 'GET,OPTIONS',
        'access-control-allow-headers':
          header(event, 'access-control-request-headers') ?? 'Accept,Content-Type',
        'access-control-max-age': '600',
      })
    }

    if (method !== 'GET') {
      return finish(405, JSON.stringify({ message: 'Method not allowed.' }), {
        allow: 'GET,OPTIONS',
      })
    }

    if (!isOutliersPath(path)) {
      return finish(404, JSON.stringify({ message: 'Not found.' }))
    }

    if (hand === 'invalid') {
      return finish(400, JSON.stringify({ message: 'Invalid hand filter. Use ?hand=R or ?hand=L.' }))
    }

    try {
      const results = await options.loadOutliers()
      const filtered =
        hand === undefined ? results : results.filter((result) => result.pitchingHand === hand)
      return finish(200, JSON.stringify(filtered))
    } catch (error: unknown) {
      log.error('outliers.compute_failed', {
        ...requestFields,
        ...serializeError(error),
      })
      return finish(500, JSON.stringify({ message: 'Unable to compute outliers.' }))
    }
  }
}

export const handler = createHandler({ loadOutliers })
