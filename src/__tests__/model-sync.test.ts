import { describe, expect, test } from 'bun:test'
import {
  buildProviderModels,
  parseListAvailableModelsLogLine,
  syncKiroProviderConfig
} from '../plugin/model-sync.js'

describe('model sync', () => {
  test('builds provider models with thinking variants for supported Claude models', () => {
    const models = buildProviderModels([
      {
        modelId: 'claude-sonnet-4.5',
        modelName: 'Claude Sonnet 4.5',
        supportedInputTypes: ['TEXT', 'IMAGE'],
        tokenLimits: { maxInputTokens: 200000, maxOutputTokens: 64000 }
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
      limit: { context: 200000, output: 64000 },
      modalities: { input: ['text', 'image'], output: ['text'] }
    })

    expect(models['claude-sonnet-4-5-thinking']?.variants).toEqual({
      low: { thinkingConfig: { thinkingBudget: 8192 } },
      medium: { thinkingConfig: { thinkingBudget: 16384 } },
      max: { thinkingConfig: { thinkingBudget: 32768 } }
    })

    expect(models.auto?.id).toBe('auto')
    expect(models['auto-thinking']).toBeUndefined()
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

  test('injects discovered models into provider config', async () => {
    const config: any = {}

    await syncKiroProviderConfig(config, 'kiro', null)

    expect(config.provider?.kiro?.name).toBe('Kiro')
    expect(config.provider?.kiro?.models?.auto?.id).toBe('auto')
    expect(config.provider?.kiro?.models?.['claude-sonnet-4-6']).toBeDefined()
  })
})
