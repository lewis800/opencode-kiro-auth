import { KiroOAuthPlugin } from './plugin.js'
import { KiroV2Plugin } from './plugin/v2.js'

export default {
  ...KiroV2Plugin,
  server: KiroOAuthPlugin
}

export { createKiroPlugin, KiroOAuthPlugin } from './plugin.js'

export type { KiroConfig } from './plugin/config/index.js'
export type { KiroAuthMethod, KiroRegion, ManagedAccount } from './plugin/types.js'
