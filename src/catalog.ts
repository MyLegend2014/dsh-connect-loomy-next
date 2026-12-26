import { readFile } from 'node:fs/promises'
import { localModelCacheCandidates } from './paths.ts'

export interface LoomyModel {
  id: string
  /** Clean model name without trailing multiplier/promo tags. */
  name: string
  contextWindow?: number
  maxTokens?: number
  supportsImages: boolean
  reasoning: boolean
  efforts: string[]
  defaultEffort?: string
  /** Points multiplier (`xN.N`), `0` = limited-time free. */
  rate?: number
  promo?: string
  tags: string[]
  image?: boolean
  isDefault?: boolean
}

export const FALLBACK_LOOMY_MODELS: readonly LoomyModel[] = [
  { id: 'spark-x2.6', name: 'Spark X2.6', contextWindow: 1_048_576, maxTokens: 131_072, supportsImages: false, reasoning: false, efforts: [], tags: [], isDefault: true, rate: 1 },
  { id: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', contextWindow: 1_000_000, maxTokens: 393_216, supportsImages: true, reasoning: true, efforts: ['none', 'low', 'medium', 'high', 'xhigh'], tags: ['推荐模型'], rate: 2 },
  { id: 'Hy4-Flash', name: 'Hy4.1 Flash', contextWindow: 1_000_000, maxTokens: 64_000, supportsImages: true, reasoning: true, efforts: ['none', 'low', 'medium', 'high'], tags: [], rate: 0.5 },
  { id: 'GLM-5.3-Flash', name: 'GLM-5.3-Flash', contextWindow: 1_048_576, maxTokens: 131_072, supportsImages: true, reasoning: true, efforts: ['none', 'low', 'medium', 'high', 'xhigh'], tags: [], rate: 0.8 },
  { id: 'qwen3.8-flash', name: 'qwen3.8-flash', contextWindow: 1_000_000, maxTokens: 131_072, supportsImages: true, reasoning: true, efforts: ['none', 'low', 'medium', 'high', 'xhigh'], tags: [], rate: 1 },
  { id: 'auto', name: '自动（上游路由）', contextWindow: 1_048_576, maxTokens: 131_072, supportsImages: true, reasoning: false, efforts: [], tags: [], rate: 1 },
]

const RATE_TAG = /[（(]\s*x\s*([0-9]+(?:\.[0-9]+)?)\s*[）)]/iu
const PROMO_TAG = /[（(]\s*([^（）()]*免费[^（）()]*)\s*[）)]/u

export function stripModelTags(name: string): string {
  return name
    .replace(/[（(]\s*x\s*[0-9]+(?:\.[0-9]+)?\s*[）)]/giu, '')
    .replace(/[（(]\s*[^（）()]*免费[^（）()]*\s*[）)]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatRate(rate: number): string {
  return `x${Number.isInteger(rate) ? rate.toFixed(1) : rate}`
}

export function modelDisplayName(model: LoomyModel): string {
  const parts: string[] = [model.name]
  if (model.promo !== undefined && model.rate !== 0) parts.push(`(${model.promo})`)
  if (model.rate !== undefined) parts.push(`(${formatRate(model.rate)})`)
  return parts.join(' ')
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function rateFromName(name: string): number | undefined {
  const match = RATE_TAG.exec(name)
  if (match?.[1] === undefined) return undefined
  const n = Number(match[1])
  return Number.isFinite(n) ? n : undefined
}

/** Parse one model entry from `/models` (token auth) or `/desktop/models` / cache. */
export function parseModelEntry(raw: unknown): LoomyModel | undefined {
  const entry = record(raw)
  if (entry === undefined) return undefined
  const id = typeof entry.id === 'string' ? entry.id.trim() : ''
  if (id === '') return undefined
  const rawName = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : id
  const caps = record(entry.capabilities) ?? {}

  // `/models` shape: capabilities.input_modalities / output_modalities
  // `/desktop/models` shape: inputTypes / outputTypes
  const inputModalities = entry.inputTypes !== undefined ? stringArray(entry.inputTypes) : stringArray(caps.input_modalities)
  const outputModalities = entry.outputTypes !== undefined ? stringArray(entry.outputTypes) : stringArray(caps.output_modalities)

  const typeField = typeof entry.type === 'string' ? entry.type : ''
  const image = typeField === 'image'
    || (outputModalities.length > 0 && !outputModalities.includes('text'))
    || (typeField !== '' && typeField !== 'chat' && outputModalities.length === 0)

  const tags = stringArray(entry.tags)
    .map(t => t)
  const rawTags = Array.isArray(entry.tags)
    ? entry.tags.map(t => record(t)?.label).filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    : []
  const mergedTags = [...new Set([...tags.filter(t => typeof t === 'string' && t !== ''), ...rawTags])]

  const efforts = stringArray(entry.reasoning_efforts)
  const supportsImages = caps.vision === true || inputModalities.includes('image')

  const multiplier = typeof entry.display_multiplier === 'number' && Number.isFinite(entry.display_multiplier)
    ? entry.display_multiplier
    : undefined
  const rate = multiplier ?? rateFromName(rawName)
  const promo = PROMO_TAG.exec(rawName)?.[1]?.trim()

  return {
    id,
    name: stripModelTags(rawName) || id,
    ...(positive(entry.context_length ?? entry.contextWindow) !== undefined ? { contextWindow: positive(entry.context_length ?? entry.contextWindow)! } : {}),
    ...(positive(entry.max_output_tokens ?? entry.outputTokenLimit) !== undefined ? { maxTokens: positive(entry.max_output_tokens ?? entry.outputTokenLimit)! } : {}),
    supportsImages,
    reasoning: caps.reasoning === true || efforts.length > 0 || entry.reasoning === true,
    efforts: efforts.length > 0 ? efforts : (caps.reasoning === true ? ['none', 'low', 'medium', 'high'] : []),
    ...(typeof entry.default_reasoning_effort === 'string' && entry.default_reasoning_effort !== '' ? { defaultEffort: entry.default_reasoning_effort } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(promo !== undefined ? { promo } : {}),
    tags: mergedTags,
    ...(image ? { image: true } : {}),
    ...(entry.is_default_model === true ? { isDefault: true } : {}),
  }
}

/** Parse `/models` or `/desktop/models` HTTP body, or a raw model array. */
export function parseModelsResponse(text: string): LoomyModel[] {
  try {
    const parsed: unknown = JSON.parse(text)
    const rec = record(parsed)
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(rec?.data) ? rec.data : Array.isArray(rec?.value) ? rec.value : []
    const models: LoomyModel[] = []
    for (const item of arr) {
      const model = parseModelEntry(item)
      if (model !== undefined) models.push(model)
    }
    return models
  } catch {
    return []
  }
}

export function parseLocalModelCache(text: string): LoomyModel[] {
  try {
    const rec = record(JSON.parse(text))
    if (rec === undefined || !Array.isArray(rec.value)) return []
    return parseModelsResponse(JSON.stringify({ data: rec.value }))
  } catch {
    return []
  }
}

export async function readLocalModelCache(): Promise<LoomyModel[]> {
  for (const path of localModelCacheCandidates()) {
    try {
      const models = parseLocalModelCache(await readFile(path, 'utf8'))
      if (models.length > 0) return models
    } catch { /* try next */ }
  }
  return []
}

/** Overlay multiplier/pricing metadata from the local cache onto API rows. */
export function mergeMultiplierInfo(primary: readonly LoomyModel[], cache: readonly LoomyModel[]): LoomyModel[] {
  const byId = new Map(cache.map(m => [m.id, m]))
  return primary.map((m) => {
    const cached = byId.get(m.id)
    if (cached === undefined) return m
    return {
      ...m,
      ...(m.rate === undefined && cached.rate !== undefined ? { rate: cached.rate } : {}),
      ...(m.tags.length === 0 && cached.tags.length > 0 ? { tags: cached.tags } : {}),
    }
  })
}

/** Filter to text-output chat models only (image/video generators never reach chat). */
export function chatModelsOf(models: readonly LoomyModel[]): LoomyModel[] {
  return models.filter(m => m.image !== true)
}

/** Holds the discovered chat roster plus the user's per-model visibility choices. */
export class LoomyCatalog {
  private discovered: readonly LoomyModel[] = chatModelsOf(FALLBACK_LOOMY_MODELS)
  private disabled = new Set<string>()
  private lastSource = 'fallback'

  setSource(source: string): void { this.lastSource = source }
  source(): string { return this.lastSource }

  setDiscovered(models: readonly LoomyModel[]): void {
    const chat = chatModelsOf(models)
    if (chat.length > 0) this.discovered = chat
  }

  setDisabledIds(ids: readonly string[]): void {
    this.disabled = new Set(ids)
  }

  /** Models exposed to DSH's model picker (enabled chat models; may be empty by user choice). */
  current(): readonly LoomyModel[] {
    return this.discovered.filter(m => !this.disabled.has(m.id))
  }

  /** All discovered chat models, including ones switched off in the card. */
  all(): readonly LoomyModel[] {
    return this.discovered
  }

  isEnabled(id: string): boolean {
    return !this.disabled.has(id)
  }
}
