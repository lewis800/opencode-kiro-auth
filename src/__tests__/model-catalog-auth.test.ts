import { describe, expect, test } from 'bun:test'
import { selectModelCatalogAccount } from '../plugin/model-sync.js'
import type { ManagedAccount } from '../plugin/types.js'

const account = (overrides: Partial<ManagedAccount> = {}): ManagedAccount => ({
  id: 'account',
  email: 'test@example.com',
  authMethod: 'idc',
  region: 'eu-west-1',
  clientId: 'client-id',
  clientSecret: 'client-secret',
  profileArn: 'profile-arn',
  refreshToken: 'refresh-token',
  accessToken: 'access-token',
  expiresAt: 20_000,
  rateLimitResetTime: 0,
  isHealthy: true,
  failCount: 0,
  ...overrides
})

describe('model catalog account selection', () => {
  test('skips an expired healthy account and selects the next valid account', () => {
    const expired = account({ id: 'expired', expiresAt: 9_999 })
    const current = account({ id: 'current', expiresAt: 20_000 })

    expect(selectModelCatalogAccount([expired, current], 10_000)?.id).toBe('current')
  })

  test('returns null when no healthy, unexpired account has a profile', () => {
    const expired = account({ id: 'expired', expiresAt: 10_000 })
    const noProfile = account({ id: 'no-profile', profileArn: undefined })
    const unhealthy = account({ id: 'unhealthy', isHealthy: false })

    expect(selectModelCatalogAccount([expired, noProfile, unhealthy], 10_000)).toBeNull()
  })
})
