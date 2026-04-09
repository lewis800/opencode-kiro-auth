import { describe, expect, test } from 'bun:test'
import { AccountSelector } from '../core/account/account-selector.js'

describe('AccountSelector', () => {
  test('re-syncs once when all stored accounts are permanently unhealthy', async () => {
    const accounts = [
      {
        id: 'acc-1',
        email: 'old@example.com',
        isHealthy: false,
        unhealthyReason: 'Refresh failed: Invalid refresh token provided'
      }
    ]

    const accountManager = {
      getAccountCount: () => accounts.length,
      getAccounts: () => [...accounts],
      getCurrentOrNext: () => accounts.find((account) => account.isHealthy) || null,
      getMinWaitTime: () => 0,
      shouldShowToast: () => false,
      addAccount: (account: any) => {
        const index = accounts.findIndex((existing) => existing.id === account.id)
        if (index === -1) accounts.push(account)
        else accounts[index] = account
      }
    }

    let syncCalls = 0
    const selector = new AccountSelector(
      accountManager as any,
      { auto_sync_kiro_cli: true, account_selection_strategy: 'lowest-usage' },
      async () => {
        syncCalls++
      },
      {
        invalidateCache: () => {},
        findAll: async () => [
          {
            id: 'acc-1',
            email: 'new@example.com',
            isHealthy: true,
            unhealthyReason: undefined
          }
        ]
      } as any
    )

    const selected = await selector.selectHealthyAccount(() => {})

    expect(syncCalls).toBe(1)
    expect(selected?.email).toBe('new@example.com')
    expect(selected?.isHealthy).toBe(true)
  })
})
