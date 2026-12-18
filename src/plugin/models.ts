import { MODEL_MAPPING, SUPPORTED_MODELS } from '../constants.js'
import { registeredModelKeys, resolveRegisteredModel } from './model-registry.js'

const THINKING_SUFFIX = '-thinking'

/**
 * Resolves an OpenCode model key to the native Kiro model id.
 *
 * Resolution order:
 * 1. The runtime registry populated by discovery (live ListAvailableModels).
 * 2. Legacy static aliases for non-discoverable SDK ids (MODEL_MAPPING).
 * 3. A structural fallback that strips any `-thinking` suffix and converts the
 *    dashed version style back to dots (claude-opus-4-8 -> claude-opus-4.8),
 *    so requests still resolve before discovery runs or for ids passed raw.
 *
 * Throws only when given an empty model.
 */
export function resolveKiroModel(model: string): string {
  if (!model) {
    const known = [...registeredModelKeys(), ...SUPPORTED_MODELS].join(', ')
    throw new Error(`Unsupported model: ${model}. Known models: ${known}`)
  }

  const registered = resolveRegisteredModel(model)
  if (registered) return registered

  const base = model.endsWith(THINKING_SUFFIX) ? model.slice(0, -THINKING_SUFFIX.length) : model

  const legacy = MODEL_MAPPING[model] || MODEL_MAPPING[base]
  if (legacy) return legacy

  return deriveKiroModelId(base)
}

/**
 * Structural inverse of the discovery key derivation. Converts a provider key
 * such as `claude-opus-4-8` to the native id `claude-opus-4.8`.
 * Only version segments (digit-dash-digit) become dots; name separators stay.
 */
function deriveKiroModelId(base: string): string {
  return base.replace(/(\d)-(\d)/g, '$1.$2')
}
