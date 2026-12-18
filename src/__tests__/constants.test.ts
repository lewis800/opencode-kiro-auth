import { describe, expect, test } from 'bun:test'
import { isLongContextModel } from '../constants.js'

describe('isLongContextModel', () => {
  test('returns true for any -1m model variant', () => {
    for (const model of [
      'claude-sonnet-4-5-1m',
      'claude-opus-4-6-1m',
      'claude-opus-4-6-1m-thinking'
    ]) {
      expect(isLongContextModel(model)).toBe(true)
    }
  })

  test('returns false for standard context models', () => {
    for (const model of ['claude-opus-4-8', 'claude-sonnet-4-6', 'auto']) {
      expect(isLongContextModel(model)).toBe(false)
    }
  })

  test('returns false for unknown model strings', () => {
    expect(isLongContextModel('unknown-model')).toBe(false)
    expect(isLongContextModel('')).toBe(false)
    expect(isLongContextModel('claude-sonnet-4-6')).toBe(false)
  })
})
