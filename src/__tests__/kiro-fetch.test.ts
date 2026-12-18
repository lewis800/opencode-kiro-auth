import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { kiroFetch } from '../kiro/fetch.js'
import { pollKiroIDCToken } from '../kiro/oauth-idc.js'

const HEADROOM_TRANSPORT_STATE = Symbol.for('headroom.opencode.transport')
let savedFetch: typeof fetch
let savedHeadroomState: unknown

beforeEach(() => {
  savedFetch = globalThis.fetch
  savedHeadroomState = (globalThis as any)[HEADROOM_TRANSPORT_STATE]
})

afterEach(() => {
  globalThis.fetch = savedFetch
  if (savedHeadroomState === undefined) {
    delete (globalThis as any)[HEADROOM_TRANSPORT_STATE]
  } else {
    ;(globalThis as any)[HEADROOM_TRANSPORT_STATE] = savedHeadroomState
  }
})

describe('kiroFetch', () => {
  test('bypasses Headroom transport for Kiro upstream requests', async () => {
    let routedFetchCalled = false
    const directResponse = new Response('direct')
    const directFetch = (async () => directResponse) as unknown as typeof fetch

    ;(globalThis as any)[HEADROOM_TRANSPORT_STATE] = { originalFetch: directFetch }
    globalThis.fetch = (async () => {
      routedFetchCalled = true
      throw new Error('request was routed through Headroom')
    }) as unknown as typeof fetch

    const response = await kiroFetch('https://oidc.eu-west-1.amazonaws.com/token')

    expect(response).toBe(directResponse)
    expect(routedFetchCalled).toBe(false)
  })

  test('OIDC token polling sends requests to AWS without Headroom rewriting', async () => {
    const directUrls: string[] = []
    const directFetch = (async (...args: Parameters<typeof fetch>) => {
      directUrls.push(String(args[0]))
      return new Response(
        JSON.stringify({ access_token: 'dummy-access', refresh_token: 'dummy-refresh' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    ;(globalThis as any)[HEADROOM_TRANSPORT_STATE] = { originalFetch: directFetch }
    globalThis.fetch = (async () => {
      throw new Error('request was routed through Headroom')
    }) as unknown as typeof fetch

    const result = await pollKiroIDCToken(
      'dummy-client',
      'dummy-secret',
      'dummy-device-code',
      0,
      1,
      'eu-west-1'
    )

    expect(directUrls).toEqual(['https://oidc.eu-west-1.amazonaws.com/token'])
    expect(result.accessToken).toBe('dummy-access')
  })

  test('uses global fetch when Headroom transport is not installed', async () => {
    const response = new Response('global')
    globalThis.fetch = (async () => response) as unknown as typeof fetch

    expect(await kiroFetch('https://oidc.eu-west-1.amazonaws.com/token')).toBe(response)
  })
})
