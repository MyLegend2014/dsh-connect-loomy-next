import { randomBytes, randomUUID } from 'node:crypto'
import { DEFAULT_LOOMY_VERSION, LOOMY_BASE_URL } from './shared.ts'
import type { LoomyCreditRecord, LoomyCreditsView } from './shared.ts'
import type { LoomyModel } from './catalog.ts'
import { mergeMultiplierInfo, parseModelsResponse } from './catalog.ts'

const SUCCESS_CODES = new Set(['000000', '0', '200'])

export class LoomyUpstreamError extends Error {
  readonly code: string
  readonly status?: number
  readonly sessionDead: boolean
  readonly retryable: boolean
  readonly traceId?: string

  constructor(message: string, options: { code: string; status?: number; sessionDead?: boolean; retryable?: boolean; traceId?: string }) {
    super(message)
    this.name = 'LoomyUpstreamError'
    this.code = options.code
    if (options.status !== undefined) this.status = options.status
    this.sessionDead = options.sessionDead === true
    this.retryable = options.retryable === true
    if (options.traceId !== undefined) this.traceId = options.traceId
  }
}

function redactText(text: string): string {
  return text.replace(/[A-Za-z0-9_-]{28,}/gu, '[redacted]').slice(0, 300)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function envelopeError(parsed: unknown, httpStatus: number): LoomyUpstreamError | undefined {
  if (!isRecord(parsed)) return undefined
  const rawCode = parsed.code
  const code = typeof rawCode === 'string' ? rawCode : typeof rawCode === 'number' ? String(rawCode) : undefined
  if (code !== undefined && SUCCESS_CODES.has(code)) return undefined
  if (code === undefined) return undefined
  const desc = typeof parsed.desc === 'string' ? parsed.desc : typeof parsed.message === 'string' ? parsed.message : `上游业务错误 ${code}`
  const traceId = typeof parsed.trace_id === 'string' ? parsed.trace_id : typeof parsed.traceId === 'string' ? parsed.traceId : undefined
  const sessionDead = code === '100002'
  const rateLimited = code === '100003' || code === '10429' || code === '6004' || /频繁|繁忙|限流|rate/iu.test(desc)
  return new LoomyUpstreamError(redactText(desc), {
    code,
    status: httpStatus,
    sessionDead,
    retryable: !sessionDead && (rateLimited || httpStatus === 429 || httpStatus >= 500),
    ...(traceId !== undefined ? { traceId } : {}),
  })
}

/** OpenAI-compatible error body (`{ error: { message, code, type } }`). */
function openAiError(parsed: unknown, httpStatus: number): LoomyUpstreamError | undefined {
  if (!isRecord(parsed) || !isRecord(parsed.error)) return undefined
  const message = typeof parsed.error.message === 'string' ? parsed.error.message : `上游请求失败 (HTTP ${httpStatus})`
  const code = typeof parsed.error.code === 'string' || typeof parsed.error.code === 'number'
    ? String(parsed.error.code)
    : String(httpStatus)
  const sessionDead = httpStatus === 401 || code === '100002' || /登录已失效|invalid.*(token|session)|unauthorized/iu.test(message)
  return new LoomyUpstreamError(redactText(message), {
    code,
    status: httpStatus,
    sessionDead,
    retryable: !sessionDead && (httpStatus === 429 || httpStatus >= 500),
  })
}

export function buildLoomyTracingHeaders(version: string = DEFAULT_LOOMY_VERSION): Record<string, string> {
  const hex = (n: number): string => randomBytes(n).toString('hex')
  return {
    traceparent: `00-${hex(16)}-${hex(8)}-01`,
    chatid: `chat-${randomUUID()}`,
    msgid: `msg-${randomUUID()}`,
    'loomy-version': version,
    invokeorigin: 'user',
    'x-session-affinity': `ses_${randomBytes(16).toString('hex')}`,
  }
}

export interface LoomyUpstreamClientOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  loomyVersion?: () => string
}

export class LoomyUpstreamClient {
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly loomyVersion: () => string

  constructor(options: LoomyUpstreamClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.timeoutMs = options.timeoutMs ?? 20_000
    this.loomyVersion = options.loomyVersion ?? (() => DEFAULT_LOOMY_VERSION)
  }

  private url(baseURL: string, path: string): string {
    return `${(baseURL || LOOMY_BASE_URL).replace(/\/+$/u, '')}${path}`
  }

  /** Platform endpoints authenticate with the bare `token:` header (NOT Bearer). */
  private async platformGet(
    baseURL: string,
    path: string,
    session: string,
    signal?: AbortSignal,
  ): Promise<{ parsed: unknown; httpStatus: number; text: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Loomy request timed out')), this.timeoutMs)
    timer.unref?.()
    try {
      const response = await this.fetchImpl(this.url(baseURL, path), {
        method: 'GET',
        headers: {
          accept: 'application/json',
          token: session,
          'user-agent': 'dsh-connect-loomy-next/0.1.0',
        },
        signal: signal !== undefined ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      })
      const text = await response.text()
      let parsed: unknown
      try { parsed = text.length > 0 ? JSON.parse(text) : undefined } catch { parsed = undefined }
      if (response.status === 401 || response.status === 403) {
        throw new LoomyUpstreamError('Loomy 登录已失效或无权限', { code: String(response.status), status: response.status, sessionDead: true })
      }
      const envErr = envelopeError(parsed, response.status)
      if (envErr !== undefined) throw envErr
      if (!response.ok) {
        throw new LoomyUpstreamError(`Loomy 接口返回 HTTP ${response.status}`, {
          code: String(response.status),
          status: response.status,
          retryable: response.status === 429 || response.status >= 500,
        })
      }
      return { parsed, httpStatus: response.status, text }
    } catch (error) {
      if (error instanceof LoomyUpstreamError) throw error
      throw new LoomyUpstreamError(`Loomy 网络请求失败：${error instanceof Error ? error.message : String(error)}`, {
        code: 'network',
        retryable: true,
      })
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Model catalog: prefers `GET /models` (`token:` header); falls back to
   * `GET /desktop/models` (`Authorization: Bearer`) if the build only serves
   * the desktop endpoint.
   */
  async fetchModels(
    session: string,
    baseURL: string = LOOMY_BASE_URL,
    cache: readonly LoomyModel[] = [],
    signal?: AbortSignal,
  ): Promise<{ models: LoomyModel[]; source: string }> {
    try {
      const result = await this.platformGet(baseURL, '/models', session, signal)
      const models = parseModelsResponse(result.text)
      if (models.length > 0) return { models: mergeMultiplierInfo(models, cache), source: '/models' }
    } catch (error) {
      if (error instanceof LoomyUpstreamError && error.sessionDead) throw error
    }

    // Fallback: /desktop/models with Bearer auth.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Loomy request timed out')), this.timeoutMs)
    timer.unref?.()
    try {
      const response = await this.fetchImpl(this.url(baseURL, '/desktop/models'), {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${session}`,
          ...buildLoomyTracingHeaders(this.loomyVersion()),
        },
        signal: signal !== undefined ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      })
      const text = await response.text()
      const models = parseModelsResponse(text)
      if (response.ok && models.length > 0) return { models: mergeMultiplierInfo(models, cache), source: '/desktop/models' }
      throw new LoomyUpstreamError('未能拉取 Loomy 模型目录（上游返回为空或格式不符）', {
        code: 'bad_models',
        status: response.status,
        retryable: true,
      })
    } finally {
      clearTimeout(timer)
    }
  }

  /** Points balances + ledger rows from `GET /points/records` (v1). */
  async fetchPoints(
    session: string,
    baseURL: string = LOOMY_BASE_URL,
    signal?: AbortSignal,
  ): Promise<LoomyCreditsView> {
    const { parsed } = await this.platformGet(
      baseURL,
      '/points/records?pageNo=1&pageSize=20&recordType=all',
      session,
      signal,
    )
    const root = isRecord(parsed) ? parsed : {}
    const data = isRecord(root.data) ? root.data : root
    const balance = num(data.balance)
    const dailyBalance = num(data.dailyBalance)
    const availableBalance = num(data.availableBalance)
    if (balance === undefined || dailyBalance === undefined || availableBalance === undefined) {
      throw new LoomyUpstreamError('积分响应缺少 balance / dailyBalance / availableBalance 字段', {
        code: 'bad_points',
        retryable: true,
      })
    }
    const list = Array.isArray(data.list) ? data.list : []
    const records: LoomyCreditRecord[] = []
    for (const row of list) {
      if (!isRecord(row)) continue
      const points = num(row.pointsActual)
      const balanceAfter = num(row.balanceAfter)
      if (points === undefined || balanceAfter === undefined) continue
      const model = typeof row.modelName === 'string' && row.modelName.trim() !== '' ? row.modelName : undefined
      records.push({
        description: typeof row.description === 'string' ? row.description : '',
        direction: row.direction === 'credit' ? 'credit' : 'debit',
        points,
        balanceAfter,
        createdAt: epochMs(row.createdAt),
        ...(model !== undefined ? { model } : {}),
      })
    }
    return { balance, dailyBalance, availableBalance, fetchedAt: Date.now(), records }
  }

  /** Identity probe for verifying a session works without spending chat points. */
  async fetchIdentity(
    session: string,
    baseURL: string = LOOMY_BASE_URL,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const { parsed } = await this.platformGet(baseURL, '/user/identity', session, signal)
    if (isRecord(parsed) && isRecord(parsed.data)) return parsed.data
    return isRecord(parsed) ? parsed : {}
  }

  /**
   * Raw chat completions request (`Authorization: Bearer <session>` + tracing
   * headers). Never logs the session.
   */
  async chatCompletions(
    session: string,
    body: unknown,
    baseURL: string = LOOMY_BASE_URL,
    signal?: AbortSignal,
  ): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Loomy chat request timed out')), 20 * 60 * 1000)
    timer.unref?.()
    const signalToUse = signal !== undefined ? AbortSignal.any([signal, controller.signal]) : controller.signal
    try {
      const response = await this.fetchImpl(this.url(baseURL, '/chat/completions'), {
        method: 'POST',
        headers: {
          accept: 'text/event-stream',
          'content-type': 'application/json',
          authorization: `Bearer ${session}`,
          ...buildLoomyTracingHeaders(this.loomyVersion()),
        },
        body: JSON.stringify(body),
        signal: signalToUse,
      })
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
      // Loomy reports failures as HTTP 200 + JSON envelope even on chat endpoints.
      if (!response.ok || contentType.includes('application/json')) {
        const text = await response.text()
        let parsed: unknown
        try { parsed = JSON.parse(text) } catch { parsed = undefined }
        const err = openAiError(parsed, response.status)
          ?? envelopeError(parsed, response.status)
          ?? new LoomyUpstreamError(`Loomy 对话请求失败 (HTTP ${response.status}): ${redactText(text)}`, {
            code: String(response.status),
            status: response.status,
            retryable: response.status === 429 || response.status >= 500,
          })
        throw err
      }
      return response
    } finally {
      clearTimeout(timer)
    }
  }
}

function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function epochMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return Date.now()
}
