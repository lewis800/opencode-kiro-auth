import { describe, expect, test } from 'bun:test'
import { buildV2Models } from '../plugin/v2-models.js'

describe('V2 Kiro models', () => {
  test('maps discovered models and reasoning variants into the V2 schema', () => {
    const models = buildV2Models(
      [
        {
          modelId: 'claude-opus-4.8',
          modelName: 'Claude Opus 4.8',
          supportedInputTypes: ['TEXT', 'IMAGE'],
          tokenLimits: { maxInputTokens: 1_000_000, maxOutputTokens: 128_000 },
          additionalModelRequestFieldsSchema: {
            properties: {
              thinking: {},
              output_config: { properties: { effort: { enum: ['low', 'high'] } } },
              max_tokens: { maximum: 128_000 }
            }
          }
        }
      ],
      'kiro'
    )

    expect(models.map((model) => model.id)).toEqual(['claude-opus-4-8', 'claude-opus-4-8-thinking'])
    expect(models[0]).toMatchObject({
      modelID: 'claude-opus-4-8',
      providerID: 'kiro',
      name: 'Claude Opus 4.8',
      compatibility: { reasoningField: 'reasoning_content' },
      capabilities: { input: ['text', 'image'], output: ['text'] },
      time: { released: 0 },
      cost: [],
      status: 'active',
      enabled: true,
      limit: { context: 1_000_000, output: 128_000 }
    })
    expect(models[1]?.variants).toEqual([
      { id: 'low', body: { providerOptions: { thinkingConfig: { thinkingBudget: 32_000 } } } },
      { id: 'high', body: { providerOptions: { thinkingConfig: { thinkingBudget: 96_000 } } } }
    ])
  })

  test('does not invent models when discovery returns none', () => {
    expect(buildV2Models([], 'kiro')).toEqual([])
  })
})
