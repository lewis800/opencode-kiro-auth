import { describe, expect, test } from 'bun:test'
import { clearRegisteredModels, resolveRegisteredModel } from '../plugin/model-registry.js'
import {
  buildProviderModels,
  parseListAvailableModelsLogLine,
  syncKiroProviderConfig
} from '../plugin/model-sync.js'

const thinkingSchema = (effortEnum: string[], defaultEffort: string, maxTokens: number) => ({
  properties: {
    thinking: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['adaptive', 'disabled'] },
        display: { type: 'string', enum: ['summarized', 'omitted'] }
      },
      required: ['type']
    },
    output_config: {
      properties: { effort: { enum: effortEnum, default: defaultEffort } }
    },
    max_tokens: { minimum: 1024, maximum: maxTokens }
  }
})

describe('model sync', () => {
  test('builds a thinking variant only when the model schema declares thinking', () => {
    const models = buildProviderModels([
      {
        modelId: 'claude-sonnet-4.5',
        modelName: 'Claude Sonnet 4.5',
        supportedInputTypes: ['TEXT', 'IMAGE'],
        tokenLimits: { maxInputTokens: 200000, maxOutputTokens: 64000 }
        // no additionalModelRequestFieldsSchema -> no thinking
      },
      {
        modelId: 'auto',
        modelName: 'Auto',
        supportedInputTypes: ['TEXT', 'IMAGE'],
        tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
      }
    ])

    expect(models['claude-sonnet-4-5']).toEqual({
      id: 'claude-sonnet-4.5',
      name: 'Claude Sonnet 4.5',
      provider: { npm: '@ai-sdk/github-copilot' },
      limit: { context: 200000, output: 64000 },
      modalities: { input: ['text', 'image'], output: ['text'] }
    })

    // Non-thinking model (null schema) must NOT get a thinking variant.
    expect(models['claude-sonnet-4-5-thinking']).toBeUndefined()
    // ...and must not declare reasoning.
    expect(models['claude-sonnet-4-5']?.reasoning).toBeUndefined()

    expect(models.auto?.id).toBe('auto')
    expect(models['auto-thinking']).toBeUndefined()
  })

  test('derives thinking variants and budgets from the native schema', () => {
    const models = buildProviderModels([
      {
        modelId: 'claude-opus-4.8',
        modelName: 'Claude Opus 4.8',
        supportedInputTypes: ['TEXT', 'IMAGE'],
        tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 128000 },
        additionalModelRequestFieldsSchema: thinkingSchema(
          ['low', 'medium', 'high', 'xhigh', 'max'],
          'high',
          128000
        )
      }
    ])

    expect(models['claude-opus-4-8']?.id).toBe('claude-opus-4.8')
    expect(models['claude-opus-4-8']?.limit).toEqual({ context: 1000000, output: 128000 })
    // Thinking-capable models declare reasoning on the base id too, since the
    // model streams native reasoning without the -thinking variant.
    expect(models['claude-opus-4-8']?.reasoning).toBe(true)
    expect(models['claude-opus-4-8-thinking']?.reasoning).toBe(true)
    // The interleaved field tells OpenCode's parser reasoning arrives as
    // `reasoning_content`; reasoning:true alone is insufficient.
    expect(models['claude-opus-4-8']?.interleaved).toEqual({ field: 'reasoning_content' })
    expect(models['claude-opus-4-8-thinking']?.interleaved).toEqual({ field: 'reasoning_content' })

    // Budgets are maxTokens * fraction: low .25, medium .5, high .75, xhigh .9, max 1.0
    expect(models['claude-opus-4-8-thinking']?.variants).toEqual({
      low: { thinkingConfig: { thinkingBudget: 32000 } },
      medium: { thinkingConfig: { thinkingBudget: 64000 } },
      high: { thinkingConfig: { thinkingBudget: 96000 } },
      xhigh: { thinkingConfig: { thinkingBudget: 115200 } },
      max: { thinkingConfig: { thinkingBudget: 128000 } }
    })
  })

  test('adds Haiku 5.5 effort variants when Kiro omits the native schema', () => {
    clearRegisteredModels()
    const models = buildProviderModels([
      {
        modelId: 'claude-haiku-5.5',
        modelName: 'Claude Haiku 5.5',
        tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
      }
    ])

    expect(models['claude-haiku-5-5']?.reasoning).toBe(true)
    expect(models['claude-haiku-5-5-thinking']?.variants).toEqual({
      low: { thinkingConfig: { thinkingBudget: 8192 } },
      medium: { thinkingConfig: { thinkingBudget: 16384 } },
      high: { thinkingConfig: { thinkingBudget: 24576 } },
      xhigh: { thinkingConfig: { thinkingBudget: 29491 } },
      max: { thinkingConfig: { thinkingBudget: 32768 } }
    })
    expect(resolveRegisteredModel('claude-haiku-5-5-thinking')).toBe('claude-haiku-5.5')
  })

  test('registers discovered models for request-path resolution', () => {
    clearRegisteredModels()
    buildProviderModels([
      {
        modelId: 'claude-opus-4.8',
        modelName: 'Claude Opus 4.8',
        tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 128000 },
        additionalModelRequestFieldsSchema: thinkingSchema(['low', 'high'], 'high', 128000)
      },
      {
        modelId: 'minimax-m2.1',
        modelName: 'MiniMax M2.1',
        tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
      }
    ])

    // Provider key (dashed) resolves back to the native dotted id.
    expect(resolveRegisteredModel('claude-opus-4-8')).toBe('claude-opus-4.8')
    // The thinking variant resolves to the same native id.
    expect(resolveRegisteredModel('claude-opus-4-8-thinking')).toBe('claude-opus-4.8')
    expect(resolveRegisteredModel('minimax-m2-1')).toBe('minimax-m2.1')
    expect(resolveRegisteredModel('unknown')).toBeUndefined()
  })

  test('parses ListAvailableModels entries from Kiro logs', () => {
    const parsed = parseListAvailableModelsLogLine(
      '2026-04-10 08:47:10.110 [info] {"clientName":"CodeWhispererRuntimeClient","commandName":"ListAvailableModelsCommand","output":{"defaultModel":{"modelId":"auto","modelName":"Auto"},"models":[{"modelId":"claude-sonnet-4.5","modelName":"Claude Sonnet 4.5"}]}}'
    )

    expect(parsed).toEqual({
      defaultModel: { modelId: 'auto', modelName: 'Auto' },
      models: [{ modelId: 'claude-sonnet-4.5', modelName: 'Claude Sonnet 4.5' }]
    })
  })

  test('sets provider shell even when discovery yields no models', async () => {
    const config: any = {}

    // null auth + no live API; in a clean environment log discovery yields
    // nothing and there is no static fallback, so models may be empty.
    await syncKiroProviderConfig(config, 'kiro', null)

    expect(config.provider?.kiro?.name).toBe('Kiro')
    expect(config.provider?.kiro?.npm).toBe('@ai-sdk/github-copilot')
    expect(config.provider?.kiro?.models).toBeDefined()
    expect(typeof config.provider?.kiro?.models).toBe('object')
  })
})
