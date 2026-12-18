import { describe, expect, test } from 'bun:test'
import { clearRegisteredModels, registerModel } from '../plugin/model-registry.js'
import { resolveKiroModel } from '../plugin/models.js'

describe('resolveKiroModel', () => {
  test('resolves from the discovery registry first', () => {
    clearRegisteredModels()
    registerModel('claude-opus-4-8', 'claude-opus-4.8')

    expect(resolveKiroModel('claude-opus-4-8')).toBe('claude-opus-4.8')
    // thinking variant resolves to the same native id
    expect(resolveKiroModel('claude-opus-4-8-thinking')).toBe('claude-opus-4.8')
  })

  test('falls back to structural dotted/dashed derivation when unregistered', () => {
    clearRegisteredModels()

    // Not registered: derive by turning version dashes into dots.
    expect(resolveKiroModel('claude-opus-4-8')).toBe('claude-opus-4.8')
    expect(resolveKiroModel('claude-sonnet-4-6-thinking')).toBe('claude-sonnet-4.6')
    expect(resolveKiroModel('minimax-m2-1')).toBe('minimax-m2.1')
  })

  test('resolves legacy SDK aliases via MODEL_MAPPING', () => {
    clearRegisteredModels()

    expect(resolveKiroModel('qwen3-coder-480b')).toBe('QWEN3_CODER_480B_A35B_1_0')
    expect(resolveKiroModel('minimax-m2')).toBe('MINIMAX_MINIMAX_M2')
  })

  test('passes through a model with no version segment unchanged', () => {
    clearRegisteredModels()
    expect(resolveKiroModel('auto')).toBe('auto')
    expect(resolveKiroModel('claude-sonnet-4')).toBe('claude-sonnet-4')
  })

  test('throws only on empty model', () => {
    clearRegisteredModels()
    expect(() => resolveKiroModel('')).toThrow()
  })
})
