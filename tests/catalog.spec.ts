import { describe, expect, it } from 'vitest'
import { LoomyCatalog, chatModelsOf, modelDisplayName, parseModelsResponse } from '../src/catalog.ts'

const API_MODELS = JSON.stringify({
  object: 'list',
  data: [
    {
      id: 'spark-x2.6',
      name: 'Spark-X2.6 (x1.0)',
      type: 'chat',
      context_length: 1048576,
      max_output_tokens: 131072,
      is_default_model: true,
      reasoning_efforts: ['none', 'low', 'medium', 'high'],
      default_reasoning_effort: 'low',
      capabilities: { reasoning: true, vision: false, output_modalities: ['text'], input_modalities: ['text'] },
    },
    {
      id: 'img-1',
      name: 'Image Gen',
      type: 'image',
      capabilities: { output_modalities: ['image'], input_modalities: ['text'] },
    },
  ],
})

const DESKTOP_MODELS = JSON.stringify({
  object: 'list',
  data: [
    { id: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', display_multiplier: 2, contextWindow: 1000000, outputTokenLimit: 393216, inputTypes: ['text', 'image'], outputTypes: ['text'], tags: [{ label: '推荐模型' }] },
    { id: 'video-1', name: 'Seedance', display_multiplier: 1.89, inputTypes: ['text'], outputTypes: ['video'] },
  ],
})

describe('model catalog parsing', () => {
  it('parses /models entries and filters non-text outputs', () => {
    const models = parseModelsResponse(API_MODELS)
    expect(models).toHaveLength(2)
    expect(chatModelsOf(models)).toHaveLength(1)
    const m = models[0]!
    expect(m.id).toBe('spark-x2.6')
    expect(m.name).toBe('Spark-X2.6')
    expect(m.rate).toBe(1)
    expect(modelDisplayName(m)).toBe('Spark-X2.6 (x1.0)')
  })

  it('parses /desktop/models and local-cache shapes including multipliers and tags', () => {
    const models = parseModelsResponse(DESKTOP_MODELS)
    const chat = chatModelsOf(models)
    expect(chat).toHaveLength(1)
    expect(chat[0]!.rate).toBe(2)
    expect(chat[0]!.supportsImages).toBe(true)
    expect(chat[0]!.tags).toEqual(['推荐模型'])
  })

  it('tracks enabled/disabled model visibility in LoomyCatalog', () => {
    const catalog = new LoomyCatalog()
    catalog.setDiscovered(parseModelsResponse(DESKTOP_MODELS))
    expect(catalog.current().map(m => m.id)).toContain('deepseek-v4.1-flash-1214')
    catalog.setDisabledIds(['deepseek-v4.1-flash-1214'])
    expect(catalog.current().map(m => m.id)).not.toContain('deepseek-v4.1-flash-1214')
    expect(catalog.all().map(m => m.id)).toContain('deepseek-v4.1-flash-1214')
  })
})
