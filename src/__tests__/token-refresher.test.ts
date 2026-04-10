import { describe, expect, test } from 'bun:test'
import { TokenRefresher } from '../core/auth/token-refresher.js'

describe('TokenRefresher', () => {
  test('recovers from access denied by forcing a token refresh', async () => {
    const savedAccounts: any[] = []
    const account = {
      id: 'acc-1',
      email: 'user@example.com',
      accessToken: 'old-access',
      refreshToken: 'refresh-token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      expiresAt: 0,
      region: 'eu-central-1',
      oidcRegion: 'eu-west-1',
      profileArn: 'arn:aws:codewhisperer:eu-central-1:123:profile/ABC'
    }

    const accountManager = {
      toAuthDetails: (input: any) => ({
        access: input.accessToken,
        refresh: input.refreshToken,
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        expiresAt: input.expiresAt,
        region: input.region,
        oidcRegion: input.oidcRegion,
        profileArn: input.profileArn
      }),
      updateFromAuth: (input: any, auth: any) => {
        input.accessToken = auth.access
        input.expiresAt = auth.expiresAt
      },
      getAccounts: () => [account],
      markUnhealthy: () => {
        throw new Error('markUnhealthy should not be called when recovery succeeds')
      }
    }

    const refresher = new TokenRefresher(
      {
        token_expiry_buffer_ms: 120000,
        auto_sync_kiro_cli: true,
        account_selection_strategy: 'lowest-usage'
      },
      accountManager as any,
      async () => {
        throw new Error('syncFromKiroCli should not be called when refresh succeeds')
      },
      {
        batchSave: async (accounts: any[]) => {
          savedAccounts.push(...accounts)
        },
        invalidateCache: () => {},
        findAll: async () => []
      } as any,
      async () => ({
        access: 'new-access',
        refresh: 'refresh-token',
        expires: Date.now() + 3600000,
        authMethod: 'idc',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        region: 'eu-central-1',
        oidcRegion: 'eu-west-1',
        profileArn: 'arn:aws:codewhisperer:eu-central-1:123:profile/ABC'
      })
    )

    const toasts: Array<{ message: string; variant: string }> = []
    const result = await refresher.recoverFromAccessDenied(account as any, (message, variant) => {
      toasts.push({ message, variant })
    })

    expect(result.recovered).toBe(true)
    expect(account.accessToken).toBe('new-access')
    expect(savedAccounts).toHaveLength(1)
    expect(toasts.map((toast) => toast.message)).toEqual([
      '403 from Kiro. Refreshing credentials and retrying once...',
      'Kiro credentials refreshed after 403. Retrying...'
    ])
  })
})
