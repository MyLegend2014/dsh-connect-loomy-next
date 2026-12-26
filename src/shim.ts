/**
 * Loopback OpenAI-compatible gateway for Loomy.
 *
 * pi-ai talks to `http://127.0.0.1:<port>/v1/chat/completions` using a random
 * process-local secret; this gateway resolves the real Loomy session per
 * request (so account edits apply immediately), injects Loomy tracing headers,
 * fails over between pool accounts on session-expired/rate-limit errors, and
 * guarantees a terminal `finish_reason` + `[DONE]` so pi-ai never stalls on an
 * upstream stream that closes silently.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { LoomyCatalog } from './catalog.ts'
import type { ResolvedAccount } from './auth.ts'
import { LoomyUpstreamClient, LoomyUpstreamError } from './upstream.ts'
import { LOOMY_BASE_URL } from './shared.ts'
import { AccountConcurrencyGate } from './concurrency.ts'

export const DEFAULT_MAX_CONCURRENT_PER_ACCOUNT = 3
const REQUEST_BODY_LIMIT = 64 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 20 * 60 * 1000

export interface LoomyShim {
  ready: Promise<void>
  baseUrl(): string
  token(): string
  close(): Promise<void>
}

export interface LoomyShimOptions {
  catalog: LoomyCatalog
  baseURL: () => string
  loomyVersion: () => string
  /** Enabled accounts in priority order (store accounts + optional desktop plaintext). */
  resolveAccounts: () => Promise<ResolvedAccount[]>
  poolEnabled: () => boolean
  /** Max in-flight upstream chat requests per account (default 3; Loomy busy-limit is around 5). */
  maxConcurrentPerAccount?: () => number
  upstream?: LoomyUpstreamClient
  logger?: { warn(...args: unknown[]): void; info?(...args: unknown[]): void }
  onAccountEvent?: (event: { accountId: string; ok: boolean; error?: string }) => void
}

export function loopbackHost(host: string | undefined): boolean {
  if (host === undefined) return false
  const h = host.toLowerCase().replace(/:\d+$/u, '')
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]'
}

export function loopbackOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === '' || origin === 'null') return true
  try {
    const url = new URL(origin)
    return url.protocol === 'dsh-app:' || loopbackHost(url.host)
  } catch {
    return false
  }
}

export function prepareLoomyChatBody(source: string, catalog: LoomyCatalog): string {
  try {
    const parsed: unknown = JSON.parse(source)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return source
    const body = parsed as Record<string, unknown>
    body.stream = true
    body.stream_options = { ...(typeof body.stream_options === 'object' && body.stream_options !== null ? body.stream_options as Record<string, unknown> : {}), include_usage: true }
    if (typeof body.reasoningEffort === 'string' && typeof body.reasoning_effort !== 'string') {
      body.reasoning_effort = body.reasoningEffort
      delete body.reasoningEffort
    }
    if (body.max_tokens === undefined && typeof body.max_completion_tokens === 'number') {
      body.max_tokens = body.max_completion_tokens
    }
    if (typeof body.model !== 'string' || body.model.trim() === '') {
      const fallback = catalog.current()[0]
      if (fallback !== undefined) body.model = fallback.id
    }
    if (Array.isArray(body.messages)) {
      for (const item of body.messages) {
        if (typeof item === 'object' && item !== null && (item as Record<string, unknown>).role === 'developer') {
          (item as Record<string, unknown>).role = 'system'
        }
      }
    }
    return JSON.stringify(body)
  } catch {
    return source
  }
}

function authorized(req: IncomingMessage, secret: string): boolean {
  const bearer = /^Bearer\s+(.+)$/iu.exec(req.headers.authorization ?? '')?.[1]
  if (bearer === undefined) return false
  const a = Buffer.from(bearer)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

function json(res: ServerResponse, status: number, value: unknown): void {
  const payload = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) })
  res.end(payload)
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk)
    length += buffer.length
    if (length > REQUEST_BODY_LIMIT) throw new Error('request body too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function errorStatusOf(error: unknown): number {
  if (error instanceof LoomyUpstreamError) {
    if (error.sessionDead) return 401
    if (error.status !== undefined && error.status >= 400 && error.status < 600) return error.status
    return error.retryable ? 503 : 400
  }
  return 500
}

/** Read the full SSE body and emit lines while guaranteeing finish_reason + [DONE]. */
async function forwardGuardedSse(
  upstream: Response,
  res: ServerResponse,
  onChunk: () => void,
): Promise<void> {
  if (upstream.body === null) {
    res.end('data: [DONE]\n\n')
    return
  }
  const reader = upstream.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let carry = ''
  let sawDone = false
  let sawFinishReason = false
  let streamId = `chatcmpl-loomy-${randomBytes(6).toString('hex')}`
  let streamModel = 'loomy'
  let streamCreated = Math.floor(Date.now() / 1000)

  const handleLine = (line: string): void => {
    const trimmed = line.replace(/\r$/u, '')
    if (trimmed === '') {
      res.write('\n')
      return
    }
    if (trimmed.startsWith('data:')) {
      const data = trimmed.slice(5).trim()
      if (data === '[DONE]') {
        sawDone = true
      } else if (data.startsWith('{')) {
        try {
          const obj = JSON.parse(data) as Record<string, unknown>
          if (typeof obj.id === 'string' && obj.id !== '') streamId = obj.id
          if (typeof obj.model === 'string' && obj.model !== '') streamModel = obj.model
          if (typeof obj.created === 'number') streamCreated = obj.created
          if (Array.isArray(obj.choices)) {
            for (const choice of obj.choices) {
              if (typeof choice === 'object' && choice !== null && (choice as Record<string, unknown>).finish_reason != null) {
                sawFinishReason = true
              }
            }
          }
        } catch { /* non-JSON keepalive: pass through */ }
      }
    }
    res.write(`${trimmed}\n`)
    onChunk()
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    carry += decoder.decode(value, { stream: true })
    let nl = carry.indexOf('\n')
    while (nl !== -1) {
      handleLine(carry.slice(0, nl))
      carry = carry.slice(nl + 1)
      nl = carry.indexOf('\n')
    }
  }
  carry += decoder.decode()
  if (carry.length > 0) handleLine(carry)

  if (!sawFinishReason) {
    res.write(`data: ${JSON.stringify({
      id: streamId,
      object: 'chat.completion.chunk',
      created: streamCreated,
      model: streamModel,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    })}\n\n`)
  }
  if (!sawDone) res.write('data: [DONE]\n\n')
  res.end()
}

export function createLoomyShim(options: LoomyShimOptions): LoomyShim {
  const secret = randomBytes(32).toString('base64url')
  const upstream = options.upstream ?? new LoomyUpstreamClient({ loomyVersion: options.loomyVersion })
  const gate = new AccountConcurrencyGate(() => options.maxConcurrentPerAccount?.() ?? DEFAULT_MAX_CONCURRENT_PER_ACCOUNT)
  let lastAccountId: string | undefined

  const server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      options.logger?.warn('dsh-connect-loomy-next: unhandled gateway error', error)
      if (!res.headersSent) json(res, 500, { error: { message: 'internal gateway error', type: 'internal' } })
      else if (!res.writableEnded) res.end()
    })
  })
  server.keepAliveTimeout = 75_000
  server.headersTimeout = 80_000

  const ready = new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  server.listen(0, '127.0.0.1')

  const baseUrl = (): string => {
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Loomy gateway is not listening')
    return `http://127.0.0.1:${address.port}`
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!loopbackHost(req.headers.host)) return json(res, 403, { error: { message: 'loopback host required' } })
    if (!loopbackOrigin(req.headers.origin)) return json(res, 403, { error: { message: 'loopback origin required' } })
    if (!authorized(req, secret)) return json(res, 401, { error: { message: 'invalid gateway credential' } })

    const url = req.url ?? '/'
    if (req.method === 'GET' && url.startsWith('/healthz')) return json(res, 200, { ok: true })
    if (req.method === 'GET' && url.startsWith('/v1/models')) {
      return json(res, 200, {
        object: 'list',
        data: options.catalog.current().map(m => ({ id: m.id, object: 'model', created: 0, owned_by: 'loomy' })),
      })
    }
    if (req.method !== 'POST' || !url.startsWith('/v1/chat/completions')) {
      return json(res, 404, { error: { message: 'not found' } })
    }
    const type = req.headers['content-type'] ?? ''
    if (!type.toLowerCase().startsWith('application/json')) {
      return json(res, 415, { error: { message: 'Content-Type must be application/json' } })
    }

    const controller = new AbortController()
    res.on('close', () => { if (!res.writableEnded) controller.abort() })
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])

    let accounts: ResolvedAccount[]
    try {
      accounts = await options.resolveAccounts()
    } catch (error) {
      return json(res, 503, { error: { message: error instanceof Error ? error.message : 'failed to read Loomy credentials' } })
    }
    if (accounts.length === 0) {
      return json(res, 503, {
        error: {
          message: '未找到可用的 Loomy 登录态：请在「设置 → DSH Connect Loomy Next」中粘贴 session 添加账号，或在已登录的 Loomy 桌面端生成明文登录态后点刷新。',
          type: 'missing_credential',
          code: 'loomy_not_signed_in',
        },
      })
    }

    const prepared = prepareLoomyChatBody(await readBody(req), options.catalog)
    const candidates = options.poolEnabled() ? accounts : accounts.slice(0, 1)
    let lastError: unknown
    for (let index = 0; index < candidates.length; index += 1) {
      const account = candidates[index]
      if (account === undefined) continue
      if (signal.aborted) {
        lastError = new Error('request aborted')
        break
      }
      let releaseSlot: (() => void) | undefined
      try {
        // Per-account concurrency gate: queue when this account already has
        // MAX concurrent upstream chat calls in flight, so a burst of parallel
        // DSH requests does not trip Loomy's ~5-concurrency busy 429.
        releaseSlot = await gate.acquire(account.id, signal)
        const response = await upstream.chatCompletions(
          account.credential.session,
          JSON.parse(prepared),
          options.baseURL() || LOOMY_BASE_URL,
          signal,
        )
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        lastAccountId = account.id
        options.onAccountEvent?.({ accountId: account.id, ok: true })
        try {
          await forwardGuardedSse(response, res, () => {})
        } catch (streamError) {
          options.logger?.warn('dsh-connect-loomy-next: Loomy stream ended abnormally mid-flight', streamError)
          // Close cleanly so the caller gets a well-formed finish instead of a hang.
          res.write(`data: ${JSON.stringify({
            id: `chatcmpl-loomy-${randomBytes(4).toString('hex')}`,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: 'loomy',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\ndata: [DONE]\n\n`)
          res.end()
        }
        return
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
          lastError = error
          break
        }
        lastError = error
        const message = error instanceof Error ? error.message : String(error)
        options.onAccountEvent?.({ accountId: account.id, ok: false, error: message })
        const isLoomy = error instanceof LoomyUpstreamError
        const canFailover = options.poolEnabled() && (!isLoomy || error.sessionDead || error.retryable)
        options.logger?.warn(`dsh-connect-loomy-next: chat via account ${account.id} failed (${message})${canFailover && index + 1 < candidates.length ? '; trying next pool account' : ''}`)
        if (!canFailover) break
      } finally {
        // Hold the slot for the whole stream; release on completion, error,
        // failover, or client abort.
        releaseSlot?.()
      }
    }

    if (signal.aborted || res.destroyed || res.writableEnded) return
    const status = errorStatusOf(lastError)
    const message = lastError instanceof Error ? lastError.message : 'Loomy request failed'
    json(res, status, {
      error: {
        message: `${message}${lastAccountId !== undefined && status === 401 ? '（请检查登录态是否过期）' : ''}`,
        type: status === 401 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : 'upstream_error',
        code: lastError instanceof LoomyUpstreamError ? lastError.code : String(status),
      },
    })
  }

  return {
    ready,
    baseUrl,
    token: () => secret,
    close: () => new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
