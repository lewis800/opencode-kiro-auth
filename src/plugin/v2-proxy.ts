import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const MAX_REQUEST_BYTES = 16 * 1024 * 1024
const CHAT_COMPLETIONS_PATH = '/v1/chat/completions'

type ToastFunction = (message: string, variant: 'info' | 'warning' | 'success' | 'error') => void
type KiroExecutor = (input: string, init: RequestInit) => Promise<Response>

export interface KiroProxy {
  baseURL: string
  apiKey: string
  close: () => Promise<void>
}

/**
 * Exposes the existing OpenAI-compatible Kiro request handler to V2 providers,
 * whose provider transport does not expose the V1 custom-fetch hook.
 */
export async function createKiroProxy(
  execute: KiroExecutor,
  showToast: ToastFunction,
  region: string
): Promise<KiroProxy> {
  const apiKey = randomBytes(32).toString('hex')
  const target = `https://q.${region}.amazonaws.com/generateAssistantResponse`

  const server = createServer((request, response) => {
    void handleRequest(request, response, execute, showToast, target, apiKey).catch(() => {
      sendJson(response, 502, { error: { message: 'Kiro request failed', type: 'server_error' } })
    })
  })

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error)
    server.once('error', onError)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError)
      resolve()
    })
  })

  const address = server.address()
  if (!address || typeof address === 'string') {
    await closeServer(server)
    throw new Error('Kiro proxy did not receive a TCP address')
  }

  return {
    baseURL: `http://127.0.0.1:${address.port}`,
    apiKey,
    close: () => closeServer(server)
  }
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  execute: KiroExecutor,
  showToast: ToastFunction,
  target: string,
  apiKey: string
): Promise<void> {
  if (request.method !== 'POST' || request.url !== CHAT_COMPLETIONS_PATH) {
    sendJson(response, request.method === 'POST' ? 404 : 405, {
      error: { message: 'Not found', type: 'invalid_request_error' }
    })
    return
  }

  const suppliedKey = request.headers['x-kiro-proxy-key']
  const actualBuffer = Buffer.from(typeof suppliedKey === 'string' ? suppliedKey : '')
  const expectedBuffer = Buffer.from(apiKey)
  if (
    actualBuffer.byteLength !== expectedBuffer.byteLength ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    sendJson(response, 401, { error: { message: 'Unauthorized', type: 'authentication_error' } })
    return
  }

  const contentType = request.headers['content-type'] || ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    sendJson(response, 415, {
      error: { message: 'Expected application/json', type: 'invalid_request_error' }
    })
    return
  }

  const body = await readBody(request)
  if (body === null) {
    sendJson(response, 413, {
      error: { message: 'Request body too large', type: 'invalid_request_error' }
    })
    return
  }

  try {
    const parsed: unknown = JSON.parse(body)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(response, 400, {
        error: { message: 'Expected a JSON object', type: 'invalid_request_error' }
      })
      return
    }
  } catch {
    sendJson(response, 400, {
      error: { message: 'Malformed JSON body', type: 'invalid_request_error' }
    })
    return
  }

  const upstream = await execute(target, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body
  })

  response.writeHead(upstream.status, filterResponseHeaders(upstream.headers))
  if (!upstream.body) {
    response.end()
    return
  }

  const reader = upstream.body.getReader()
  let clientDisconnected = false
  response.once('close', () => {
    if (!response.writableEnded) {
      clientDisconnected = true
      reader.cancel().catch(() => {})
    }
  })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done || clientDisconnected) break
      if (!response.write(value)) {
        await new Promise<void>((resolve) => {
          response.once('drain', resolve)
          response.once('close', resolve)
        })
      }
    }
    response.end()
  } catch (error) {
    reader.cancel(error).catch(() => {})
    if (!response.headersSent) {
      sendJson(response, 502, { error: { message: 'Kiro response failed', type: 'server_error' } })
    } else {
      response.destroy(error instanceof Error ? error : undefined)
    }
  }

  // The toast callback is deliberately accepted to keep the proxy boundary
  // parallel with V1's request handler contract; request errors are surfaced
  // through the returned HTTP response rather than leaking details to clients.
  void showToast
}

function readBody(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let length = 0
    let tooLarge = Number(request.headers['content-length']) > MAX_REQUEST_BYTES

    request.on('data', (chunk: Buffer | string) => {
      if (tooLarge) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      length += buffer.byteLength
      if (length > MAX_REQUEST_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(buffer)
    })
    request.once('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')))
    request.once('error', reject)
  })
}

function filterResponseHeaders(headers: Headers): Record<string, string> {
  const filtered: Record<string, string> = {}
  const hopByHop = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade'])
  headers.forEach((value, key) => {
    if (!hopByHop.has(key.toLowerCase())) filtered[key] = value
  })
  return filtered
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded || response.headersSent) return
  const serialized = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(serialized),
    'cache-control': 'no-store'
  })
  response.end(serialized)
}

function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve()
      return
    }
    server.close((error) => (error ? reject(error) : resolve()))
  })
}
