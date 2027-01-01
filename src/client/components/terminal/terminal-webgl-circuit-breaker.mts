export const webglCircuitStates = Object.freeze({
  healthy: 'HEALTHY',
  tripped: 'TRIPPED'
})

export type WebglCircuitState = typeof webglCircuitStates[keyof typeof webglCircuitStates]
type CircuitEvent = 'tripped' | 'reset'
type CircuitListener = (event: {
  type: CircuitEvent
  snapshot: { state: WebglCircuitState, generation: number, reason: string | null }
}) => void

declare global {
  export interface Window {
    __terminalWebglDiagnostic?: Readonly<{ circuitState: WebglCircuitState, generation: number }>
  }
}

export function createWebglCircuitBreaker ({ onListenerError = () => {} }: {
  onListenerError?(error: unknown): void
} = {}) {
  let state: WebglCircuitState = webglCircuitStates.healthy
  let generation = 0
  let reason: string | null = null
  const listeners = new Set<CircuitListener>()

  function getSnapshot () {
    return { state, generation, reason }
  }

  function emit (type: CircuitEvent) {
    const event = { type, snapshot: getSnapshot() }
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch (error) {
        onListenerError(error)
      }
    }
  }

  return {
    getSnapshot,
    isWebglAllowed: () => state === webglCircuitStates.healthy,
    trip (nextReason = 'unexpected context loss') {
      if (state === webglCircuitStates.tripped) return false
      state = webglCircuitStates.tripped
      generation++
      reason = nextReason
      emit('tripped')
      return true
    },
    reset () {
      if (state === webglCircuitStates.healthy) return false
      state = webglCircuitStates.healthy
      generation++
      reason = null
      emit('reset')
      return true
    },
    subscribe (listener: CircuitListener) {
      listeners.add(listener)
      return {
        dispose: () => listeners.delete(listener)
      }
    }
  }
}

const webglCircuit = createWebglCircuitBreaker({
  onListenerError: error => console.error('WebGL circuit listener failed', error)
})

export const getWebglCircuitSnapshot = () => webglCircuit.getSnapshot()
export const isWebglAllowed = () => webglCircuit.isWebglAllowed()
export const tripWebglCircuit = (reason?: string) => webglCircuit.trip(reason)
export const resetWebglCircuit = () => webglCircuit.reset()
export const subscribeWebglCircuit = (listener: CircuitListener) => webglCircuit.subscribe(listener)

if (typeof window !== 'undefined') {
  window.__terminalWebglDiagnostic = Object.freeze({
    get circuitState () { return getWebglCircuitSnapshot().state },
    get generation () { return getWebglCircuitSnapshot().generation }
  })
}
