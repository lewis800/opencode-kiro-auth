import { afterEach, describe, expect, test } from 'bun:test'
import { createKiroProxy } from '../plugin/v2-proxy.js'

describe('V2 Kiro proxy', () => {
  const proxies: Array<{ close: () => Promise<void> }> = []

  afterEach(async () => {
    await Promise.all(proxies.splice(0).map((proxy) => proxy.close()))
  })

  test('forwards authenticated OpenAI chat requests into the existing Kiro handler', async () => {
    let call: { url: string; init: RequestInit } | undefined
    const proxy = await createKiroProxy(
      async (url, init) => {
        call = { url, init }
        return new Response('data: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' }
        })
      },
      () => {},
      'eu-west-1'
    )
    proxies.push(proxy)

    const body = JSON.stringify({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }]
    })
    const response = await fetch(`${proxy.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer stored-kiro-oauth-token',
        'x-kiro-proxy-key': proxy.apiKey,
        'content-type': 'application/json'
      },
      body
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('data: [DONE]\n\n')
    expect(call?.url).toBe('https://q.eu-west-1.amazonaws.com/generateAssistantResponse')
    expect(call?.init.body).toBe(body)
  })

  test('rejects OAuth-authenticated requests without the local proxy key', async () => {
    let called = false
    const proxy = await createKiroProxy(
      async () => {
        called = true
        return new Response('unexpected')
      },
      () => {},
      'us-east-1'
    )
    proxies.push(proxy)

    const response = await fetch(`${proxy.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer stored-kiro-oauth-token',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ model: 'auto', messages: [] })
    })

    expect(response.status).toBe(401)
    expect(called).toBe(false)
  })

  test('rejects malformed JSON before invoking the Kiro handler', async () => {
    let called = false
    const proxy = await createKiroProxy(
      async () => {
        called = true
        return new Response('unexpected')
      },
      () => {},
      'us-east-1'
    )
    proxies.push(proxy)

    const response = await fetch(`${proxy.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'x-kiro-proxy-key': proxy.apiKey,
        'content-type': 'application/json'
      },
      body: '{'
    })

    expect(response.status).toBe(400)
    expect(called).toBe(false)
  })
})
