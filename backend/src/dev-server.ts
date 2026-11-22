/**
 * Local stand-in for API Gateway so the frontend can exercise the real handler:
 *
 *   cd backend && npm run dev:api
 *   # then, in frontend/.env.local:
 *   VITE_API_BASE_URL=http://localhost:3000
 *
 * It builds the same payload-v2 event shape the deployed integration receives,
 * so routing, CORS, and error handling behave the same locally.
 */
import { createServer } from 'node:http'
import { handler } from './handler.ts'
import { logger, serializeError } from './logging.ts'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? host}`)
  const headers = Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  )

  void handler({
    rawPath: url.pathname,
    // Match API Gateway payload v2 so ?hand=R|L works locally too.
    rawQueryString: url.search.slice(1),
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers,
    requestContext: {
      requestId: `local-${Date.now().toString(36)}`,
      http: {
        method: request.method,
        sourceIp: request.socket.remoteAddress,
      },
    },
  })
    .then((result) => {
      response.writeHead(result.statusCode, result.headers)

      if (request.method === 'HEAD' || result.statusCode === 204) {
        response.end()
        return
      }

      response.end(result.body)
    })
    .catch((error: unknown) => {
      logger.error('local_api.request_failed', serializeError(error))
      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'application/json' })
      }
      response.end(JSON.stringify({ message: 'Internal server error.' }))
    })
})

server.listen(port, host, () => {
  logger.info('local_api.listening', { url: `http://${host}:${port}/outliers` })
})

server.on('error', (error: Error) => {
  logger.error('local_api.server_error', serializeError(error))
  process.exitCode = 1
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
