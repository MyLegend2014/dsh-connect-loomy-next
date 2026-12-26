/**
 * Node-free constants and wire types shared by the Host half and the browser
 * half. Nothing here may read the filesystem, `process.env` or a session token.
 */

export const PLUGIN_ID = 'dsh-connect-loomy-next'
export const PLUGIN_DISPLAY_NAME = 'DSH Connect Loomy Next'
export const LOOMY_PROVIDER = 'loomy'
export const LOOMY_BASE_URL = 'https://loomyad.xunfei.cn/api/v1'
export const DEFAULT_LOOMY_VERSION = '2.0.2'

export const API_ROUTE_BASE = `/plugins/${PLUGIN_ID}`
export const LOOMY_STATUS_PATH = `${API_ROUTE_BASE}/usage`
export const LOOMY_ACCOUNTS_PATH = `${API_ROUTE_BASE}/accounts`
export const LOOMY_CONFIG_PATH = `${API_ROUTE_BASE}/config`
export const LOOMY_REFRESH_PATH = `${API_ROUTE_BASE}/refresh`
export const LOOMY_PROBE_PATH = `${API_ROUTE_BASE}/probe`
export const LOOMY_OPEN_CLIENT_PATH = `${API_ROUTE_BASE}/open-client`

export interface LoomyCreditRecord {
  description: string
  direction: 'credit' | 'debit'
  points: number
  balanceAfter: number
  createdAt: number
  model?: string
}

export interface LoomyCreditsView {
  /** 永久/账本余额（上游 `balance`）。 */
  balance: number
  /** 每日赠送余额（上游 `dailyBalance`）。 */
  dailyBalance: number
  /** 当前可用总额（上游 `availableBalance`）。 */
  availableBalance: number
  fetchedAt: number
  records: LoomyCreditRecord[]
}

export interface LoomyAccountView {
  id: string
  label: string
  /** 已脱敏手机号，如 182****6461。 */
  maskedPhone?: string
  source: 'store' | 'desktop' | 'plugin'
  disabled: boolean
  active: boolean
  maskedSession?: string
  credits?: LoomyCreditsView
  error?: string
}

export interface LoomyWebModel {
  id: string
  name: string
  displayName: string
  enabled: boolean
  contextWindow?: number
  maxTokens?: number
  supportsImages: boolean
  reasoning: boolean
  efforts: string[]
  defaultEffort?: string
  rate?: number
  promo?: string
  tags: string[]
  isDefault?: boolean
}

export interface LoomyProbeResult {
  ok: boolean
  latencyMs: number
  model?: string
  accountLabel?: string
  reply?: string
  pointsConsumed?: number
  error?: string
  at: number
}

/** Where the Loomy credits readout is shown inside the conversation UI. */
export type LoomyCreditPosition = 'composer' | 'stats'

/**
 * User-toggled capability preferences (the "能力" settings tab). Every field
 * applies immediately when clicked, matching dsh-connect-trae's conventions.
 */
export interface LoomyCapabilityPreferences {
  /** Show the Loomy credits pill in the conversation UI when Loomy is selected. */
  showPointsInMainUi: boolean
  /** Which composer seat renders the credits pill: model-picker row vs stats dock. */
  creditPosition: LoomyCreditPosition
  /** How often the composer credits readout re-fetches balances (minutes). */
  refreshIntervalMinutes: number
  /** Also expose the Loomy page as a right-sidebar panel entry. */
  sidebarPanel: boolean
  /** Cache usage backfill: when on, credits are refreshed after every chat turn. */
  cacheUsageBackfill: boolean
}

/** Allowed refresh interval choices for the credits readout. */
export const LOOMY_REFRESH_INTERVAL_CHOICES = [0.5, 1, 2, 5, 10, 15, 30, 60] as const
export const LOOMY_DEFAULT_REFRESH_INTERVAL_MINUTES = 2

export function defaultCapabilityPreferences(): LoomyCapabilityPreferences {
  return {
    showPointsInMainUi: false,
    creditPosition: 'composer',
    refreshIntervalMinutes: LOOMY_DEFAULT_REFRESH_INTERVAL_MINUTES,
    sidebarPanel: false,
    cacheUsageBackfill: false,
  }
}

export interface LoomyStatusView {
  provider: string
  signedIn: boolean
  poolEnabled: boolean
  followDesktopClient: boolean
  gatewayBaseUrl: string
  accountCount: number
  activeAccountId?: string
  desktopDetected: boolean
  desktopSourceLabel?: string
  desktopProblem?: string
  models: LoomyWebModel[]
  modelCount: number
  accounts: LoomyAccountView[]
  capabilities: LoomyCapabilityPreferences
  lastProbe?: LoomyProbeResult
  problem?: string
}
