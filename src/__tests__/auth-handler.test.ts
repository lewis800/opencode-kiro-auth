import { describe, expect, test } from 'bun:test'
import { AuthHandler } from '../core/auth/auth-handler.js'

describe('AuthHandler prompts', () => {
  test('shows configured IDC defaults in prompt placeholders and messages', () => {
    const handler = new AuthHandler(
      {
        idc_start_url: 'https://cmcmarkets-sso.awsapps.com/start',
        idc_region: 'eu-west-1'
      },
      {} as any
    )
    handler.setAccountManager({})

    const method = handler.getMethods()[0]
    expect(method).toBeDefined()
    expect(method?.type).toBe('oauth')

    const startUrlPrompt = method?.prompts?.[0]
    expect(startUrlPrompt?.type).toBe('text')
    if (!startUrlPrompt || startUrlPrompt.type !== 'text') {
      throw new Error('Expected start URL prompt to be a text prompt')
    }
    expect(startUrlPrompt.placeholder).toBe('https://cmcmarkets-sso.awsapps.com/start')
    expect(startUrlPrompt.message).toContain('configured default')

    const regionPrompt = method?.prompts?.[1]
    expect(regionPrompt?.type).toBe('text')
    if (!regionPrompt || regionPrompt.type !== 'text') {
      throw new Error('Expected region prompt to be a text prompt')
    }
    expect(regionPrompt.placeholder).toBe('eu-west-1')
    expect(regionPrompt.message).toContain('eu-west-1')
  })

  test('hydrates synced accounts without rewriting them to storage', async () => {
    const handler = new AuthHandler(
      {
        auto_sync_kiro_cli: true,
        account_selection_strategy: 'lowest-usage'
      },
      {
        invalidateCache: () => {},
        findAll: async () => [{ id: 'acc-1', email: 'user@example.com' }]
      } as any
    )

    const accountManager = {
      replaceAccountsCalls: [] as any[],
      replaceAccounts(accounts: any[]) {
        this.replaceAccountsCalls.push(accounts)
      },
      addAccount() {
        throw new Error('addAccount should not be called during initialize')
      }
    }

    handler.setAccountManager(accountManager)

    await handler.initialize()

    expect(accountManager.replaceAccountsCalls).toEqual([
      [{ id: 'acc-1', email: 'user@example.com' }]
    ])
  })
})
