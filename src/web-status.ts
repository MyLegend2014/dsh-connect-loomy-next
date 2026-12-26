import { execFile } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  PLUGIN_ID,
  LOOMY_ACCOUNTS_PATH,
  LOOMY_CONFIG_PATH,
  LOOMY_OPEN_CLIENT_PATH,
  LOOMY_PROBE_PATH,
  LOOMY_REFRESH_PATH,
  LOOMY_STATUS_PATH,
  LOOMY_BASE_URL,
  DEFAULT_LOOMY_VERSION,
} from './shared.ts'
import type { LoomyCapabilityPreferences, LoomyCreditsView, LoomyProbeResult, LoomyStatusView, LoomyWebModel } from './shared.ts'
import type { AccountStore, ResolvedAccount } from './auth.ts'
import { accountLabel, extractSessionInput, maskPhone, maskSession } from './auth.ts'
import { LoomyUpstreamClient, LoomyUpstreamError, buildLoomyTracingHeaders } from './upstream.ts'
import { loopbackHost, loopbackOrigin } from './shim.ts'

export interface WebStatusDeps {
  accountStore: AccountStore
  listAccounts: () => Promise<{ accounts: ResolvedAccount[]; desktopDetected: boolean; desktopSourceLabel?: string; desktopProblem?: string }>
  statusExtra: () => {
    poolEnabled: boolean
    followDesktopClient: boolean
    gatewayBaseUrl: string
    models: LoomyWebModel[]
    capabilities: LoomyCapabilityPreferences
    lastProbe?: LoomyProbeResult
  }
  baseURL: () => string
  loomyVersion: () => string
  writeSetting: (field: string, value: unknown) => Promise<void>
  refreshCatalog: () => Promise<void>
  recordProbe: (result: LoomyProbeResult) => void
  upstream?: LoomyUpstreamClient
  logger?: { warn(...args: unknown[]): void }
}

const CREDITS_TTL_MS = 60_000
const ALLOWED_SETTING_FIELDS = new Set([
  'poolEnabled', 'followDesktopClient', 'disabledModels', 'defaultReasoningEffort', 'enabled',
  'showPointsInMainUi', 'creditPosition', 'refreshIntervalMinutes', 'sidebarPanel', 'cacheUsageBackfill',
])
const BOOLEAN_SETTING_FIELDS = ['poolEnabled', 'followDesktopClient', 'enabled', 'showPointsInMainUi', 'sidebarPanel', 'cacheUsageBackfill']

function safeMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/[A-Za-z0-9_-]{28,}/gu, '[redacted]')
    .slice(0, 300)
}

function json(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function trustedBrowserRequest(req: IncomingMessage, requireCsrf: boolean): boolean {
  if (!loopbackHost(req.headers.host) || !loopbackOrigin(req.headers.origin)) return false
  // Custom header cannot be attached by a cross-origin form post; preflight is
  // never answered with CORS headers.
  if (requireCsrf && req.headers['x-loomy-next-request'] !== '1') return false
  return true
}

async function readJsonBody(req: IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.from(chunk)
    size += buf.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('JSON body must be an object')
  return parsed as Record<string, unknown>
}

export function createWebStatusHandler(deps: WebStatusDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const upstream = deps.upstream ?? new LoomyUpstreamClient({ loomyVersion: deps.loomyVersion })
  const creditsCache = new Map<string, { at: number; value: LoomyCreditsView }>()
  const creditsInflight = new Map<string, Promise<LoomyCreditsView>>()
  const lastErrorByAccount = new Map<string, string>()

  const creditsFor = async (account: ResolvedAccount, force: boolean): Promise<LoomyCreditsView> => {
    const cached = creditsCache.get(account.id)
    if (!force && cached !== undefined && Date.now() - cached.at < CREDITS_TTL_MS) return cached.value
    const inflight = creditsInflight.get(account.id)
    if (inflight !== undefined && !force) return inflight
    const p = upstream.fetchPoints(account.credential.session, deps.baseURL() || LOOMY_BASE_URL)
      .then((value) => {
        creditsCache.set(account.id, { at: Date.now(), value })
        lastErrorByAccount.delete(account.id)
        return value
      })
      .finally(() => { creditsInflight.delete(account.id) })
    creditsInflight.set(account.id, p)
    return p
  }

  const buildStatus = async (force: boolean): Promise<LoomyStatusView> => {
    const extra = deps.statusExtra()
    const resolved = await deps.listAccounts()
    const firstEnabled = resolved.accounts.find(a => !a.disabled)
    const accounts = await Promise.all(resolved.accounts.map(async (account): Promise<import('./shared.ts').LoomyAccountView> => {
      const label = account.label || accountLabel(account.credential)
      const baseView = {
        id: account.id,
        label,
        source: account.source,
        disabled: account.disabled,
        active: account.id === firstEnabled?.id,
        maskedSession: maskSession(account.credential.session),
        ...(maskPhone(account.credential.phone) !== undefined ? { maskedPhone: maskPhone(account.credential.phone)! } : {}),
      }
      if (account.disabled) return baseView
      try {
        const credits = await creditsFor(account, force)
        return { ...baseView, credits }
      } catch (error) {
        const message = safeMessage(error)
        lastErrorByAccount.set(account.id, message)
        return { ...baseView, error: message }
      }
    }))
    const signedIn = resolved.accounts.some(a => !a.disabled)
    return {
      provider: 'loomy',
      signedIn,
      poolEnabled: extra.poolEnabled,
      followDesktopClient: extra.followDesktopClient,
      gatewayBaseUrl: extra.gatewayBaseUrl,
      accountCount: accounts.length,
      ...(firstEnabled !== undefined ? { activeAccountId: firstEnabled.id } : {}),
      desktopDetected: resolved.desktopDetected,
      ...(resolved.desktopSourceLabel !== undefined ? { desktopSourceLabel: resolved.desktopSourceLabel } : {}),
      ...(resolved.desktopProblem !== undefined ? { desktopProblem: resolved.desktopProblem } : {}),
      models: extra.models,
      capabilities: extra.capabilities,
      modelCount: extra.models.filter(m => m.enabled).length,
      accounts,
      ...(extra.lastProbe !== undefined ? { lastProbe: extra.lastProbe } : {}),
      ...(signedIn ? {} : { problem: '尚未添加 Loomy 账号。可在下方粘贴 session 添加账号；若本机 Loomy 已登录，也可运行随包脚本一键导入客户端登录态（仅手动运行时访问一次钥匙串）。' }),
    }
  }

  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    try {
      if (req.method === 'GET' && url.pathname === LOOMY_STATUS_PATH) {
        if (!trustedBrowserRequest(req, false)) return json(res, 403, { error: 'request not trusted' })
        return json(res, 200, await buildStatus(url.searchParams.get('refresh') === '1'))
      }

      if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
      if (!trustedBrowserRequest(req, true)) return json(res, 403, { error: 'csrf or origin check failed' })

      if (url.pathname === LOOMY_ACCOUNTS_PATH) {
        const body = await readJsonBody(req)
        const action = typeof body.action === 'string' ? body.action : ''
        if (action === 'add') {
          const rawSession = typeof body.session === 'string' ? body.session : ''
          const session = extractSessionInput(rawSession)
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          // Verify against upstream before storing so a mistyped session never enters the pool.
          let userId: string | undefined
          let phone: string | undefined
          try {
            const identity = await upstream.fetchIdentity(session, deps.baseURL() || LOOMY_BASE_URL)
            const uid = identity.userId ?? identity.userid ?? identity.id
            if (typeof uid === 'string' || typeof uid === 'number') userId = String(uid)
          } catch (identityError) {
            try {
              await upstream.fetchModels(session, deps.baseURL() || LOOMY_BASE_URL)
            } catch (modelsError) {
              throw new Error(`会话验证未通过：${safeMessage(modelsError ?? identityError)}`)
            }
          }
          const { account, replaced } = await deps.accountStore.add({
            session,
            ...(name !== '' ? { name } : {}),
            ...(phone !== undefined ? { phone } : {}),
            ...(userId !== undefined ? { userId } : {}),
          })
          creditsCache.delete(account.id)
          await deps.refreshCatalog()
          return json(res, 200, { ok: true, id: account.id, replaced, status: await buildStatus(false) })
        }
        if (action === 'remove') {
          const id = typeof body.id === 'string' ? body.id : ''
          const ok = await deps.accountStore.remove(id)
          creditsCache.delete(id)
          await deps.refreshCatalog()
          return json(res, ok ? 200 : 404, { ok, status: await buildStatus(false) })
        }
        if (action === 'toggle') {
          const id = typeof body.id === 'string' ? body.id : ''
          const ok = await deps.accountStore.setDisabled(id, body.disabled === true)
          await deps.refreshCatalog()
          return json(res, ok ? 200 : 404, { ok, status: await buildStatus(false) })
        }
        if (action === 'prefer') {
          const id = typeof body.id === 'string' ? body.id : ''
          const ok = await deps.accountStore.prefer(id)
          await deps.refreshCatalog()
          return json(res, ok ? 200 : 404, { ok, status: await buildStatus(false) })
        }
        if (action === 'rename') {
          const id = typeof body.id === 'string' ? body.id : ''
          const ok = await deps.accountStore.rename(id, typeof body.name === 'string' ? body.name : '')
          return json(res, ok ? 200 : 404, { ok, status: await buildStatus(false) })
        }
        return json(res, 400, { error: 'unsupported action' })
      }

      if (url.pathname === LOOMY_CONFIG_PATH) {
        const body = await readJsonBody(req)
        const field = typeof body.field === 'string' ? body.field : ''
        if (!ALLOWED_SETTING_FIELDS.has(field)) return json(res, 400, { error: `field ${field} is not editable here` })
        const value = body.value
        if (field === 'disabledModels' && (!Array.isArray(value) || !value.every(v => typeof v === 'string'))) {
          return json(res, 400, { error: 'disabledModels must be string[]' })
        }
        if (BOOLEAN_SETTING_FIELDS.includes(field) && typeof value !== 'boolean') {
          return json(res, 400, { error: `${field} must be boolean` })
        }
        if (field === 'creditPosition' && value !== 'composer' && value !== 'stats') {
          return json(res, 400, { error: 'creditPosition must be "composer" or "stats"' })
        }
        if (field === 'refreshIntervalMinutes' && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
          return json(res, 400, { error: 'refreshIntervalMinutes must be a positive number' })
        }
        await deps.writeSetting(field, value)
        return json(res, 200, { ok: true, value, status: await buildStatus(false) })
      }

      if (url.pathname === LOOMY_REFRESH_PATH) {
        await deps.refreshCatalog()
        creditsCache.clear()
        return json(res, 200, { ok: true, status: await buildStatus(true) })
      }

      if (url.pathname === LOOMY_PROBE_PATH) {
        const started = Date.now()
        const body = await readJsonBody(req)
        const resolved = await deps.listAccounts()
        const account = resolved.accounts.find(a => !a.disabled)
        const extra = deps.statusExtra()
        const modelId = typeof body.modelId === 'string' && body.modelId.trim() !== ''
          ? body.modelId.trim()
          : extra.models.find(m => m.enabled)?.id
        if (account === undefined) {
          const result: LoomyProbeResult = { ok: false, latencyMs: 0, error: '没有可用账号，请先添加 Loomy session', at: Date.now() }
          deps.recordProbe(result)
          return json(res, 200, { ok: false, result, status: await buildStatus(false) })
        }
        if (modelId === undefined) {
          const result: LoomyProbeResult = { ok: false, latencyMs: 0, error: '没有可用的聊天模型', at: Date.now() }
          deps.recordProbe(result)
          return json(res, 200, { ok: false, result, status: await buildStatus(false) })
        }
        try {
          const response = await fetch(`${(deps.baseURL() || LOOMY_BASE_URL).replace(/\/+$/u, '')}/chat/completions`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
              authorization: `Bearer ${account.credential.session}`,
              ...buildLoomyTracingHeaders(deps.loomyVersion() || DEFAULT_LOOMY_VERSION),
            },
            body: JSON.stringify({
              model: modelId,
              messages: [{ role: 'user', content: 'ping' }],
              stream: false,
              max_tokens: 16,
            }),
            signal: AbortSignal.timeout(30_000),
          })
          const text = await response.text()
          const parsed = JSON.parse(text) as Record<string, unknown>
          if (typeof parsed.code === 'string' && !['000000', '0', '200'].includes(parsed.code)) {
            throw new LoomyUpstreamError(typeof parsed.desc === 'string' ? parsed.desc : `上游错误 ${parsed.code}`, { code: parsed.code })
          }
          const choices = Array.isArray(parsed.choices) ? parsed.choices as Array<Record<string, unknown>> : []
          const message = choices[0]?.message as Record<string, unknown> | undefined
          const content = typeof message?.content === 'string' && message.content !== '' ? message.content : typeof message?.reasoning_content === 'string' ? message.reasoning_content : ''
          const usage = parsed.usage as Record<string, unknown> | undefined
          const pointsConsumed = usage !== undefined && typeof usage.points_consumed === 'number' ? usage.points_consumed : undefined
          const result: LoomyProbeResult = {
            ok: true,
            latencyMs: Date.now() - started,
            model: typeof parsed.model === 'string' ? parsed.model : modelId,
            accountLabel: account.label || accountLabel(account.credential),
            reply: content.slice(0, 200) || '(空回复)',
            ...(pointsConsumed !== undefined ? { pointsConsumed } : {}),
            at: Date.now(),
          }
          deps.recordProbe(result)
          return json(res, 200, { ok: true, result, status: await buildStatus(true) })
        } catch (error) {
          const result: LoomyProbeResult = {
            ok: false,
            latencyMs: Date.now() - started,
            model: modelId,
            accountLabel: account.label || accountLabel(account.credential),
            error: safeMessage(error),
            at: Date.now(),
          }
          deps.recordProbe(result)
          return json(res, 200, { ok: false, result, status: await buildStatus(false) })
        }
      }

      if (url.pathname === LOOMY_OPEN_CLIENT_PATH) {
        openLoomyClient()
        return json(res, 200, { ok: true })
      }

      return json(res, 404, { error: 'not found' })
    } catch (error) {
      deps.logger?.warn('dsh-connect-loomy-next: web route error', safeMessage(error))
      return json(res, 400, { error: safeMessage(error) })
    }
  }
}

function openLoomyClient(): void {
  if (process.platform === 'darwin') {
    execFile('open', ['-a', '/Applications/Loomy.app'], (err) => {
      if (err !== null) execFile('open', ['-a', 'Loomy'], () => {})
    })
  } else if (process.platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', 'Loomy.exe'], () => {})
  }
}

export function registerLoomyStatusRoutes(ctx: Context, deps: WebStatusDeps): void {
  const handler = createWebStatusHandler(deps)
  ctx.effect(() => {
    const paths = [
      LOOMY_STATUS_PATH,
      LOOMY_ACCOUNTS_PATH,
      LOOMY_CONFIG_PATH,
      LOOMY_REFRESH_PATH,
      LOOMY_PROBE_PATH,
      LOOMY_OPEN_CLIENT_PATH,
    ]
    const offs = paths.map(path => ctx.webServer.register({
      kind: 'exact',
      path,
      handler,
    }))
    return () => {
      for (const off of offs) off()
    }
  }, `${PLUGIN_ID}: web status routes`)
}
