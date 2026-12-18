import { AuthHandler } from '../core/auth/auth-handler.js'
import { RequestHandler } from '../core/request/request-handler.js'
import { AccountCache } from '../infrastructure/database/account-cache.js'
import { AccountRepository } from '../infrastructure/database/account-repository.js'
import { AccountManager } from './accounts.js'
import { loadConfig } from './config/index.js'
import { discoverAvailableModels, selectModelCatalogAccount } from './model-sync.js'
import type { KiroAuthDetails, ManagedAccount } from './types.js'
import { buildV2Models } from './v2-models.js'
import { createKiroProxy } from './v2-proxy.js'

const PROVIDER_ID = 'kiro'
const INTEGRATION_METHOD_ID = 'aws-builder-id'
const OPENAI_COMPATIBLE_PACKAGE = '@opencode/ai/providers/openai-compatible'

type V2Context = {
  location: { directory: string }
  provider: {
    transform: (callback: (editor: any) => void) => Promise<unknown>
    reload: () => Promise<unknown>
  }
  integration: { transform: (callback: (editor: any) => void) => Promise<unknown> }
  command: { transform: (callback: (editor: any) => void) => Promise<unknown> }
}

type V2OAuthCredential = {
  type: 'oauth'
  methodID: string
  refresh: string
  access: string
  expires: number
  metadata?: Record<string, unknown>
}

export const KiroV2Plugin = {
  id: PROVIDER_ID,
  async setup(ctx: V2Context): Promise<() => Promise<void>> {
    const config = loadConfig(ctx.location.directory)
    const cache = new AccountCache(60000)
    const repository = new AccountRepository(cache)
    const authHandler = new AuthHandler(config, repository)
    const accountManager = await AccountManager.loadFromDisk(config.account_selection_strategy)
    authHandler.setAccountManager(accountManager)
    const requestHandler = new RequestHandler(accountManager, config, repository)
    const showToast = () => {}

    await authHandler.initialize()

    let availableModels = await discoverAvailableModels(findAuth(accountManager))
    const proxy = await createKiroProxy(
      (url, init) => {
        if (accountManager.getAccountCount() === 0) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                error: {
                  message: 'Sign in to Kiro before sending requests',
                  type: 'authentication_error'
                }
              }),
              { status: 401, headers: { 'content-type': 'application/json' } }
            )
          )
        }
        return requestHandler.handle(url, init, showToast)
      },
      showToast,
      config.default_region
    )

    try {
      await ctx.provider.transform((editor) => {
        editor.add({
          info: {
            id: PROVIDER_ID,
            name: 'Kiro',
            activation: 'enabled',
            package: OPENAI_COMPATIBLE_PACKAGE,
            headers: { 'x-kiro-proxy-key': proxy.apiKey },
            settings: { baseURL: `${proxy.baseURL}/v1`, apiKey: proxy.apiKey }
          },
          models: buildV2Models(availableModels, PROVIDER_ID)
        })
      })

      await ctx.integration.transform((editor) => {
        editor.update(PROVIDER_ID, (integration: { name: string }) => {
          integration.name = 'Kiro'
        })
        editor.method.update({
          integrationID: PROVIDER_ID,
          method: {
            id: INTEGRATION_METHOD_ID,
            type: 'oauth',
            label: 'AWS Builder ID / IAM Identity Center',
            form: [
              {
                key: 'start_url',
                type: 'string',
                title: 'IAM Identity Center Start URL',
                description:
                  'Optional. Leave blank for AWS Builder ID or to use the configured default.',
                placeholder: config.idc_start_url || 'https://your-company.awsapps.com/start',
                required: false,
                format: 'uri'
              },
              {
                key: 'idc_region',
                type: 'string',
                title: 'IAM Identity Center region',
                description: 'Optional. Leave blank to use the configured region or us-east-1.',
                placeholder: config.idc_region || 'us-east-1',
                required: false
              }
            ]
          },
          authorize: async (answer: Record<string, string>) => {
            const authMethod = authHandler.getMethods()?.find((method) => method.type === 'oauth')
            if (!authMethod || authMethod.type !== 'oauth') {
              throw new Error('Kiro OAuth is unavailable')
            }

            const result = await authMethod.authorize(answer)
            if (result.method !== 'auto') throw new Error('Unsupported Kiro OAuth flow')
            const callback = result.callback
            if (typeof callback !== 'function')
              throw new Error('Kiro OAuth callback is unavailable')

            const completion = callback().then((outcome: any): V2OAuthCredential => {
              if (outcome?.type !== 'success') throw new Error('Kiro authorization failed')
              const account = accountManager
                .getAccounts()
                .find((candidate: ManagedAccount) => candidate.accessToken === outcome.key)
              if (!account) throw new Error('Kiro account was not saved after authorization')
              return {
                type: 'oauth',
                methodID: INTEGRATION_METHOD_ID,
                refresh: account.refreshToken,
                access: account.accessToken,
                expires: account.expiresAt,
                metadata: { accountId: account.id, email: account.email }
              }
            })

            return {
              url: result.url,
              instructions: result.instructions,
              mode: 'auto' as const,
              callback: completion
            }
          }
        })
      })

      await ctx.command.transform((editor) => {
        editor.add({
          name: 'kiro-sync',
          description: 'Import Kiro CLI credentials and refresh the Kiro model catalog',
          async execute() {
            await authHandler.initialize()
            availableModels = await discoverAvailableModels(findAuth(accountManager))
            await ctx.provider.reload()
          }
        })
      })
    } catch (error) {
      await proxy.close()
      throw error
    }

    return () => proxy.close()
  }
}

function findAuth(accountManager: AccountManager): KiroAuthDetails | null {
  const account = selectModelCatalogAccount(accountManager.getAccounts())
  return account ? accountManager.toAuthDetails(account) : null
}
