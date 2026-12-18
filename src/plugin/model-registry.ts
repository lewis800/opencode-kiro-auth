/**
 * Runtime registry mapping OpenCode provider model keys (e.g. `claude-opus-4-8`
 * and its `-thinking` variant) back to the native Kiro model id the API expects
 * (e.g. `claude-opus-4.8`).
 *
 * This replaces the hand-maintained static MODEL_MAPPING table. Discovery
 * (model-sync) is the single source of truth: every model returned by
 * ListAvailableModels is registered here, so the request path resolves ids
 * from live data instead of a parallel constant that drifts out of sync.
 */
const keyToModelId = new Map<string, string>()

const THINKING_SUFFIX = '-thinking'

/**
 * Registers a provider key -> native Kiro model id. The `-thinking` variant key
 * resolves to the same native id, since thinking is a request-time field rather
 * than a distinct model.
 */
export function registerModel(providerKey: string, kiroModelId: string): void {
  if (!providerKey || !kiroModelId) return
  keyToModelId.set(providerKey, kiroModelId)
  keyToModelId.set(`${providerKey}${THINKING_SUFFIX}`, kiroModelId)
}

/** Resolves a provider key to a native Kiro model id, or undefined if unknown. */
export function resolveRegisteredModel(providerKey: string): string | undefined {
  if (!providerKey) return undefined
  const direct = keyToModelId.get(providerKey)
  if (direct) return direct
  if (providerKey.endsWith(THINKING_SUFFIX)) {
    return keyToModelId.get(providerKey.slice(0, -THINKING_SUFFIX.length))
  }
  return undefined
}

/** All known provider keys, used for diagnostics/error messages. */
export function registeredModelKeys(): string[] {
  return [...keyToModelId.keys()]
}

/** Clears the registry. Test-only. */
export function clearRegisteredModels(): void {
  keyToModelId.clear()
}
