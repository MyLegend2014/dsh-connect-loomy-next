import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  DEFAULT_LOOMY_VERSION,
  LOOMY_BASE_URL,
  LOOMY_DEFAULT_REFRESH_INTERVAL_MINUTES,
  LOOMY_PROVIDER,
  PLUGIN_ID,
  defaultCapabilityPreferences,
} from './shared.ts'
import type { LoomyCapabilityPreferences, LoomyProbeResult, LoomyWebModel } from './shared.ts'
import { AccountStore, accountLabel, readDesktopPlaintext } from './auth.ts'
import type { ResolvedAccount } from './auth.ts'
import {
  FALLBACK_LOOMY_MODELS,
  LoomyCatalog,
  chatModelsOf,
  modelDisplayName,
  readLocalModelCache,
} from './catalog.ts'
import { LoomyUpstreamClient } from './upstream.ts'
import { createLoomyShim, DEFAULT_MAX_CONCURRENT_PER_ACCOUNT } from './shim.ts'
import { createLoomyAdapter } from './adapter.ts'
import { registerLoomyStatusRoutes } from './web-status.ts'

export const name = PLUGIN_ID
export const inject = ['llm']

export const DEFAULT_CONFIG = {
  enabled: true,
  poolEnabled: true,
  followDesktopClient: true,
  authFile: '',
  disabledModels: [] as string[],
  defaultReasoningEffort: '',
  baseURL: LOOMY_BASE_URL,
  loomyVersion: DEFAULT_LOOMY_VERSION,
  showPointsInMainUi: false,
  creditPosition: 'composer' as 'composer' | 'stats',
  refreshIntervalMinutes: LOOMY_DEFAULT_REFRESH_INTERVAL_MINUTES,
  sidebarPanel: false,
  cacheUsageBackfill: false,
  maxConcurrentPerAccount: DEFAULT_MAX_CONCURRENT_PER_ACCOUNT,
}

const rawConfigSchema = z.object({
  enabled: z.boolean().default(DEFAULT_CONFIG.enabled).description('Enable the Loomy provider route'),
  poolEnabled: z.boolean().default(DEFAULT_CONFIG.poolEnabled).description('Automatically fail over to the next usable Loomy account when one is expired or rate-limited'),
  followDesktopClient: z.boolean().default(DEFAULT_CONFIG.followDesktopClient).description('Also use a PLAINTEXT auth-session.json / localStorage session written by the desktop Loomy app (never reads macOS Keychain)'),
  authFile: z.string().default(DEFAULT_CONFIG.authFile).description('Optional explicit path to a plaintext Loomy auth-session.json file'),
  disabledModels: z.array(z.string()).default(DEFAULT_CONFIG.disabledModels).description('Model ids hidden from the DSH model picker'),
  defaultReasoningEffort: z.string().default(DEFAULT_CONFIG.defaultReasoningEffort).description('Default reasoning effort (empty = upstream default)'),
  baseURL: z.string().default(DEFAULT_CONFIG.baseURL).description('Loomy OpenAI-compatible upstream base URL'),
  loomyVersion: z.string().default(DEFAULT_CONFIG.loomyVersion).description('loomy-version tracing header value'),
  showPointsInMainUi: z.boolean().default(DEFAULT_CONFIG.showPointsInMainUi).description('Show the Loomy credits readout in the conversation UI when Loomy is the selected provider'),
  creditPosition: z.union([z.const('composer'), z.const('stats')]).default(DEFAULT_CONFIG.creditPosition).description('Which composer seat renders the credits readout'),
  refreshIntervalMinutes: z.number().default(DEFAULT_CONFIG.refreshIntervalMinutes).description('Credits readout refresh interval in minutes'),
  sidebarPanel: z.boolean().default(DEFAULT_CONFIG.sidebarPanel).description('Expose the Loomy Next page as a right-sidebar panel entry'),
  cacheUsageBackfill: z.boolean().default(DEFAULT_CONFIG.cacheUsageBackfill).description('Refresh credits after each completed chat turn'),
  maxConcurrentPerAccount: z.number().default(DEFAULT_CONFIG.maxConcurrentPerAccount).description('Max in-flight Loomy chat requests per account (default 3; excess requests queue FIFO)'),
})

export const Config = typeof (rawConfigSchema as { volatile?: () => unknown }).volatile === 'function'
  ? (rawConfigSchema as unknown as { volatile(): typeof rawConfigSchema }).volatile()
  : rawConfigSchema

export type ConfigShape = typeof DEFAULT_CONFIG

interface SettingsServiceLike {
  configure?: (options: { auto?: boolean }, owner?: unknown) => unknown
  update?: (ns: string, patch: Record<string, unknown>) => Promise<unknown>
  mutate?: (ns: string, ops: unknown[], expected?: unknown) => Promise<unknown>
  describe?: () => Array<{ ns: string; value?: Record<string, unknown> }>
}

export function settingsNamespaceOf(ctx: Context): string {
  const id = (ctx as unknown as { fiber?: { entry?: { options?: { id?: string } } } })?.fiber?.entry?.options?.id
  return typeof id === 'string' && id !== '' ? id : `include:${PLUGIN_ID}`
}

export function unwrapVolatileDeep(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  const getter = (value as { get?: () => unknown }).get
  if (typeof getter === 'function') {
    try { return unwrapVolatileDeep(getter.call(value)) } catch { return undefined }
  }
  if (Array.isArray(value)) return value.map(item => unwrapVolatileDeep(item))
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = unwrapVolatileDeep(item)
  }
  return out
}

export function normalizeConfig(raw: unknown): ConfigShape {
  const unwrapped = unwrapVolatileDeep(raw)
  const rec = typeof unwrapped === 'object' && unwrapped !== null
    ? unwrapped as Record<string, unknown>
    : {}
  return {
    enabled: rec.enabled !== false,
    poolEnabled: rec.poolEnabled !== false,
    followDesktopClient: rec.followDesktopClient !== false,
    authFile: typeof rec.authFile === 'string' ? rec.authFile : '',
    disabledModels: Array.isArray(rec.disabledModels) ? rec.disabledModels.filter((v): v is string => typeof v === 'string') : [],
    defaultReasoningEffort: typeof rec.defaultReasoningEffort === 'string' ? rec.defaultReasoningEffort : '',
    baseURL: typeof rec.baseURL === 'string' && rec.baseURL.trim() !== '' ? rec.baseURL.trim() : DEFAULT_CONFIG.baseURL,
    loomyVersion: typeof rec.loomyVersion === 'string' && rec.loomyVersion.trim() !== '' ? rec.loomyVersion.trim() : DEFAULT_CONFIG.loomyVersion,
    showPointsInMainUi: rec.showPointsInMainUi === true,
    creditPosition: rec.creditPosition === 'stats' ? 'stats' : 'composer',
    refreshIntervalMinutes: typeof rec.refreshIntervalMinutes === 'number' && Number.isFinite(rec.refreshIntervalMinutes) && rec.refreshIntervalMinutes > 0
      ? rec.refreshIntervalMinutes
      : DEFAULT_CONFIG.refreshIntervalMinutes,
    sidebarPanel: rec.sidebarPanel === true,
    cacheUsageBackfill: rec.cacheUsageBackfill === true,
    maxConcurrentPerAccount: typeof rec.maxConcurrentPerAccount === 'number' && Number.isFinite(rec.maxConcurrentPerAccount) && rec.maxConcurrentPerAccount >= 1
      ? Math.min(64, Math.trunc(rec.maxConcurrentPerAccount))
      : DEFAULT_CONFIG.maxConcurrentPerAccount,
  }
}

export function capabilitiesOf(cfg: ConfigShape): LoomyCapabilityPreferences {
  return {
    showPointsInMainUi: cfg.showPointsInMainUi,
    creditPosition: cfg.creditPosition,
    refreshIntervalMinutes: cfg.refreshIntervalMinutes,
    sidebarPanel: cfg.sidebarPanel,
    cacheUsageBackfill: cfg.cacheUsageBackfill,
  }
}

export function apply(ctx: Context, config: ConfigShape = DEFAULT_CONFIG): void {
  const settingsNs = settingsNamespaceOf(ctx)
  const accountStore = new AccountStore()
  const catalog = new LoomyCatalog()
  catalog.setDiscovered(FALLBACK_LOOMY_MODELS)
  catalog.setDisabledIds(normalizeConfig(config).disabledModels)

  let localOverrides: Partial<ConfigShape> = {}
  const current = (): ConfigShape => normalizeConfig({ ...(unwrapVolatileDeep(config) as Record<string, unknown>), ...localOverrides })

  const settingsService = (): SettingsServiceLike | undefined => ctx.get('settings') as unknown as SettingsServiceLike | undefined

  const readSettingsSection = (): Record<string, unknown> => {
    try {
      const rows = settingsService()?.describe?.() ?? []
      const row = rows.find(r => r.ns === settingsNs) ?? rows.find(r => String(r.ns).endsWith(PLUGIN_ID))
      const unwrapped = unwrapVolatileDeep(row?.value)
      return typeof unwrapped === 'object' && unwrapped !== null ? unwrapped as Record<string, unknown> : {}
    } catch {
      return {}
    }
  }

  const syncFromSettings = (): void => {
    const section = readSettingsSection()
    if (Object.keys(section).length > 0) localOverrides = { ...localOverrides, ...section }
  }

  ctx.inject(['settings'], (sctx) => {
    const settings = (sctx as unknown as { settings?: SettingsServiceLike }).settings
    if (settings !== undefined && typeof settings.configure === 'function') {
      ctx.effect(() => settings.configure!({ auto: true }, ctx.fiber) as never)
    }
    ctx.effect(() => {
      const off = (ctx as unknown as { on(event: string, fn: () => void): () => void }).on('loader/volatile-update', syncFromSettings)
      return () => { off() }
    }, `${PLUGIN_ID}: settings sync`)
    syncFromSettings()
  })

  const upstream = new LoomyUpstreamClient({ loomyVersion: () => current().loomyVersion })

  /** Enabled accounts for the shim: plugin store accounts (enabled only) + optional desktop plaintext. */
  const enabledAccounts = async (): Promise<ResolvedAccount[]> => {
    const doc = await accountStore.read()
    const out: ResolvedAccount[] = doc.accounts
      .filter(a => a.disabled !== true)
      .map(a => ({
        id: a.id,
        label: accountLabel({ session: a.session, ...(a.phone !== undefined ? { phone: a.phone } : {}) }, a.name),
        source: 'store',
        disabled: false,
        credential: {
          session: a.session,
          ...(a.phone !== undefined ? { phone: a.phone } : {}),
          ...(a.userId !== undefined ? { userId: a.userId } : {}),
        },
      }))
    if (current().followDesktopClient) {
      const desktop = await readDesktopPlaintext(current().authFile || undefined)
      if (desktop !== undefined && !doc.accounts.some(a => a.session === desktop.credential.session)) {
        out.push({
          id: 'desktop-local',
          label: accountLabel(desktop.credential),
          source: 'desktop',
          disabled: false,
          credential: desktop.credential,
        })
      }
    }
    return out
  }

  /** All rows for the settings card, including disabled store accounts so they can be re-enabled. */
  const listAccountsForCard = async (): Promise<{ accounts: ResolvedAccount[]; desktopDetected: boolean; desktopSourceLabel?: string; desktopProblem?: string }> => {
    const doc = await accountStore.read()
    const seenSessions = new Set(doc.accounts.map(a => a.session))
    const rows: ResolvedAccount[] = doc.accounts.map(a => ({
      id: a.id,
      label: accountLabel({ session: a.session, ...(a.phone !== undefined ? { phone: a.phone } : {}) }, a.name),
      source: 'store',
      disabled: a.disabled === true,
      credential: {
        session: a.session,
        ...(a.phone !== undefined ? { phone: a.phone } : {}),
        ...(a.userId !== undefined ? { userId: a.userId } : {}),
      },
    }))
    const desktop = await readDesktopPlaintext(current().authFile || undefined)
    let desktopProblem: string | undefined
    if (current().followDesktopClient) {
      if (desktop !== undefined) {
        if (!seenSessions.has(desktop.credential.session)) {
          rows.push({
            id: 'desktop-local',
            label: `本机客户端 · ${accountLabel(desktop.credential)}`,
            source: 'desktop',
            disabled: false,
            credential: desktop.credential,
          })
        }
      } else {
        desktopProblem = '未在明文路径发现桌面端登录态（新版 macOS 客户端的登录态是加密的，本插件运行期不读取钥匙串；可粘贴 session 或手动运行随包导入脚本）。'
      }
    }
    return {
      accounts: rows,
      desktopDetected: desktop !== undefined,
      ...(desktop !== undefined ? { desktopSourceLabel: desktop.path } : {}),
      ...(desktopProblem !== undefined ? { desktopProblem } : {}),
    }
  }

  let lastProbe: LoomyProbeResult | undefined
  const writeSetting = async (field: string, value: unknown): Promise<void> => {
    localOverrides = { ...localOverrides, [field]: value }
    const settings = settingsService()
    if (settings?.update !== undefined) {
      await settings.update(settingsNs, { [field]: value })
    } else if (settings?.mutate !== undefined) {
      await settings.mutate(settingsNs, [{ op: 'set', path: [field], value }], undefined)
    }
    catalog.setDisabledIds(current().disabledModels)
    adapterRef?.invalidate()
    announceCatalog()
  }

  let adapterRef: ReturnType<typeof createLoomyAdapter> | undefined
  let refreshInFlight: Promise<void> | undefined

  const webModelRows = (): LoomyWebModel[] => catalog.all().map(m => ({
    id: m.id,
    name: m.name,
    displayName: modelDisplayName(m),
    enabled: catalog.isEnabled(m.id),
    ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
    ...(m.maxTokens !== undefined ? { maxTokens: m.maxTokens } : {}),
    supportsImages: m.supportsImages,
    reasoning: m.reasoning,
    efforts: m.efforts,
    ...(m.defaultEffort !== undefined ? { defaultEffort: m.defaultEffort } : {}),
    ...(m.rate !== undefined ? { rate: m.rate } : {}),
    ...(m.promo !== undefined ? { promo: m.promo } : {}),
    tags: m.tags,
    ...(m.isDefault === true ? { isDefault: true } : {}),
  }))

  const announceCatalog = (): void => {
    ctx.emit('llm/models-updated', LOOMY_PROVIDER)
  }

  const refreshCatalogNow = async (): Promise<void> => {
    catalog.setDisabledIds(current().disabledModels)
    const localCache = await readLocalModelCache()
    if (localCache.length > 0 && catalog.source() === 'fallback') {
      catalog.setDiscovered(localCache)
      catalog.setSource('local-cache')
    }
    const accounts = await enabledAccounts()
    const first = accounts[0]
    if (first !== undefined) {
      try {
        const { models, source } = await upstream.fetchModels(first.credential.session, current().baseURL, localCache)
        const chat = chatModelsOf(models)
        if (chat.length > 0) {
          catalog.setDiscovered(chat)
          catalog.setSource(source)
        }
      } catch (error) {
        ctx.logger.warn(`dsh-connect-loomy-next: live model discovery failed (${error instanceof Error ? error.message : String(error)}); using ${catalog.source()}`)
        if (catalog.all().length === 0 && localCache.length > 0) catalog.setDiscovered(localCache)
      }
    } else if (localCache.length > 0) {
      catalog.setDiscovered(localCache)
      catalog.setSource('local-cache')
    }
    catalog.setDisabledIds(current().disabledModels)
    adapterRef?.invalidate()
    announceCatalog()
  }

  const refreshCatalog = (): Promise<void> => {
    if (refreshInFlight !== undefined) return refreshInFlight
    refreshInFlight = refreshCatalogNow().finally(() => { refreshInFlight = undefined })
    return refreshInFlight
  }

  const gatewayRef = createLoomyShim({
    catalog,
    baseURL: () => current().baseURL,
    loomyVersion: () => current().loomyVersion,
    resolveAccounts: enabledAccounts,
    poolEnabled: () => current().poolEnabled,
    maxConcurrentPerAccount: () => current().maxConcurrentPerAccount,
    upstream,
    logger: ctx.logger,
  })

  // Register the status routes immediately (available even while the gateway warms up).
  ctx.inject(['webServer'], (webCtx) => {
    registerLoomyStatusRoutes(webCtx, {
      accountStore,
      listAccounts: listAccountsForCard,
      statusExtra: () => ({
        poolEnabled: current().poolEnabled,
        followDesktopClient: current().followDesktopClient,
        gatewayBaseUrl: `${gatewayRef.baseUrl()}/v1`,
        models: webModelRows(),
        capabilities: capabilitiesOf(current()),
        ...(lastProbe !== undefined ? { lastProbe } : {}),
      }),
      baseURL: () => current().baseURL,
      loomyVersion: () => current().loomyVersion,
      writeSetting,
      refreshCatalog,
      recordProbe: (result) => { lastProbe = result },
      upstream,
      logger: ctx.logger,
    })
  })

  let closed = false
  let timer: ReturnType<typeof setInterval> | undefined
  let disposeRegistration: () => void = () => {}

  ctx.effect(() => () => {
    closed = true
    if (timer !== undefined) clearInterval(timer)
    disposeRegistration()
    void gatewayRef.close()
  }, `${PLUGIN_ID}: lifecycle`)

  void gatewayRef.ready.then(async () => {
    if (closed) return
    await refreshCatalog()
    if (closed) return

    const loomy = createLoomyAdapter({
      shim: gatewayRef,
      catalog,
      provider: LOOMY_PROVIDER,
      displayName: 'Loomy',
      defaultEffort: () => current().defaultReasoningEffort,
      resolveAttachments: () => ctx.get('attachments'),
    })
    adapterRef = loomy

    const releaseAdapter = ctx.llm.registerAdapter([LOOMY_PROVIDER], loomy.adapter)
    const releaseDirectory = ctx.llm.registerConfigurableProviders([{
      provider: LOOMY_PROVIDER,
      displayName: 'Loomy',
      settingsNs,
      settingsPath: [],
      declared: false,
    }])
    const releaseDiscovery = ctx.llm.registerModelDiscovery(settingsNs, async (_request, signal) => {
      await refreshCatalog().catch(() => {})
      if (signal?.aborted) return []
      return catalog.current().map(m => ({
        id: m.id,
        name: modelDisplayName(m),
        contextWindow: Math.max(1, Math.trunc(m.contextWindow ?? 128_000)),
        maxTokens: Math.max(1, Math.trunc(m.maxTokens ?? 32_768)),
      }))
    })

    disposeRegistration = () => {
      releaseDiscovery()
      releaseDirectory()
      releaseAdapter()
    }
    ctx.effect(() => () => disposeRegistration(), `${PLUGIN_ID}: llm registrations`);

    (ctx as unknown as { on(event: string, listener: () => void): void }).on('loader/volatile-update', () => {
      const cfg = current()
      catalog.setDisabledIds(cfg.disabledModels)
      loomy.invalidate()
      announceCatalog()
    })

    // Background catalog refresh every 10 minutes keeps newly released models
    // visible without any credentials leaving the machine.
    timer = setInterval(() => { void refreshCatalog() }, 10 * 60 * 1000)
    timer.unref?.()
    ctx.logger.info(`dsh-connect-loomy-next: provider "${LOOMY_PROVIDER}" registered (settingsNs=${settingsNs}, source=${catalog.source()})`)
  }).catch((error: unknown) => {
    ctx.logger.error(`dsh-connect-loomy-next: failed to start Loomy gateway: ${error instanceof Error ? error.message : String(error)}`)
  })
}

export { createLoomyAdapter } from './adapter.ts'
export { AccountStore, extractSessionInput, maskPhone, maskSession, parseAuthSessionDocument, readDesktopPlaintext } from './auth.ts'
export { LoomyCatalog, parseModelEntry, parseModelsResponse, parseLocalModelCache, chatModelsOf, modelDisplayName } from './catalog.ts'
export { LoomyUpstreamClient, LoomyUpstreamError } from './upstream.ts'
export { createLoomyShim, prepareLoomyChatBody } from './shim.ts'
export { createWebStatusHandler } from './web-status.ts'
export * from './shared.ts'
