import { createProvider } from '@earendil-works/pi-ai'
import type { Api, AuthContext, CredentialStore, Model, ThinkingLevelMap } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { LOOMY_PROVIDER } from './shared.ts'
import type { LoomyCatalog, LoomyModel } from './catalog.ts'
import { modelDisplayName } from './catalog.ts'
import type { LoomyShim } from './shim.ts'

export const STREAM_IDLE_TIMEOUT_MS = 1_200_000

const INERT_AUTH: { credentials: CredentialStore; authContext: AuthContext } = {
  credentials: {
    async read() { return undefined },
    async list() { return [] },
    async modify() { throw new Error('Loomy credentials are managed by dsh-connect-loomy-next') },
    async delete() {},
  },
  authContext: {
    async env() { return undefined },
    async fileExists() { return false },
  },
}

const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } as const

const LOOMY_COMPAT = {
  supportsStore: false,
  supportsDeveloperRole: false,
  supportsReasoningEffort: true,
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  maxTokensField: 'max_tokens',
  thinkingFormat: 'openai',
}

export function thinkingLevelMapFor(efforts: readonly string[]): ThinkingLevelMap {
  const map: Record<string, string | null> = {
    off: null,
    minimal: null,
    low: null,
    medium: null,
    high: null,
    xhigh: null,
    max: null,
  }
  for (const effort of efforts) {
    if (effort === 'none') map.off = 'none'
    else if (['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) map[effort] = effort
  }
  return map as ThinkingLevelMap
}

export function toPiModel(model: LoomyModel, baseUrl: string): Model<Api> {
  const reasoning = model.reasoning && model.efforts.length > 0
  return {
    id: model.id,
    name: modelDisplayName(model),
    provider: LOOMY_PROVIDER,
    api: 'openai-completions',
    baseUrl,
    input: model.supportsImages ? ['text', 'image'] : ['text'],
    reasoning,
    ...(reasoning ? { thinkingLevelMap: thinkingLevelMapFor(model.efforts) } : {}),
    contextWindow: model.contextWindow ?? 128_000,
    maxTokens: model.maxTokens ?? 32_768,
    cost: { ...NO_COST },
    compat: LOOMY_COMPAT,
  } as unknown as Model<Api>
}

export interface LoomyAdapter {
  adapter: LlmAdapter
  invalidate(): void
}

export interface LoomyAdapterOptions {
  shim: LoomyShim
  catalog: LoomyCatalog
  provider?: string
  displayName?: string
  defaultEffort?: () => string
  resolveAttachments?: unknown
}

export function createLoomyAdapter(options: LoomyAdapterOptions): LoomyAdapter {
  const providerId = options.provider ?? LOOMY_PROVIDER
  const providerName = options.displayName ?? 'Loomy'

  const buildModels = (): Model<Api>[] => {
    const baseUrl = `${options.shim.baseUrl()}/v1`
    return options.catalog.current().map(model => toPiModel(model, baseUrl))
  }

  const provider = {
    ...createProvider({
      id: providerId,
      name: providerName,
      auth: {
        apiKey: {
          name: 'Loomy session (loopback gateway)',
          async resolve({ credential }: { credential?: { key?: string } }) {
            const apiKey = credential?.key ?? options.shim.token()
            return { auth: { apiKey }, source: 'dsh-connect-loomy-next' }
          },
        },
      },
      models: buildModels(),
      api: openAICompletionsApi(),
    }),
    getModels: buildModels,
  }

  const profileFor = (): ResolvedPiAiProviderProfile => ({
    provider: providerId,
    displayName: providerName,
    streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
    retryPolicy: resolveRetryPolicy(undefined, 'dsh-connect-loomy-next retryPolicy'),
    configuredMaxTokens: new Map(),
    modelErrors: new Map(),
    ...(options.defaultEffort !== undefined && options.defaultEffort() !== '' ? { reasoning: options.defaultEffort() } : {}),
    maxRequestImages: 1e6,
    imageOffloadCountQuantum: 1e6,
    requestImageBudgetCount: 14,
    maxRequestImageBytes: 20_971_520,
    requestImagePixelBudget: 4_194_304,
    requestImageMaxBytes: 1_048_576,
    piProvider: provider,
  } as ResolvedPiAiProviderProfile)

  let profiles = new Map([[providerId, profileFor()]])

  const adapter = new PiAiAdapter({
    profiles: () => profiles,
    auth: INERT_AUTH,
    resolveApiKey: async () => options.shim.token(),
    ...(options.resolveAttachments !== undefined ? { resolveAttachments: options.resolveAttachments } : {}),
  } as never)

  return {
    adapter: adapter as unknown as LlmAdapter,
    invalidate() {
      profiles = new Map([[providerId, profileFor()]])
    },
  }
}
