import { describe, expect, test } from 'bun:test'
import legacyPlugin, { KiroOAuthPlugin } from '../index.js'

describe('OpenCode plugin entrypoint', () => {
  test('exposes V2 default setup and V1 server entrypoints', () => {
    expect(legacyPlugin.id).toBe('kiro')
    expect(typeof legacyPlugin.setup).toBe('function')
    expect(typeof legacyPlugin.server).toBe('function')
    expect(legacyPlugin.server).toBe(KiroOAuthPlugin)
  })
})
