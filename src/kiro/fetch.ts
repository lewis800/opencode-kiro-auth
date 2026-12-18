type HeadroomTransportState = {
  originalFetch?: typeof fetch
}

const HEADROOM_TRANSPORT_STATE = Symbol.for('headroom.opencode.transport')

/**
 * Kiro's AWS endpoints must be reached directly; the Headroom transport proxy
 * rejects these OAuth/API upstreams. Use its saved native fetch when installed,
 * while retaining the normal global fetch in environments without Headroom.
 */
export function kiroFetch(...args: Parameters<typeof fetch>): ReturnType<typeof fetch> {
  const state = Reflect.get(globalThis, HEADROOM_TRANSPORT_STATE) as
    | HeadroomTransportState
    | undefined
  const upstreamFetch = state?.originalFetch ?? globalThis.fetch

  return upstreamFetch(...args)
}
