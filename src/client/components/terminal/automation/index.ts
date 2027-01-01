// Per-terminal-tab automation binding.
// Subscribes to the attach addon's decoded stream (before coalescing)
// and feeds it into a TriggerEngine that auto-sends responses.
import TriggerEngine, { type Rule, type TriggerOptions } from './trigger-engine.ts'

interface TriggerManagerOptions extends Pick<TriggerOptions, 'send' | 'onFire'> {
  attachAddon?: {
    addDataTap(fn: (chunk: string) => void): () => void
    socket?: { moving?: boolean }
  }
  getTriggers?(): readonly Rule[]
}

function signature (rules: readonly Rule[]) {
  try {
    return JSON.stringify((rules || []).map(r => [
      r.id, r.enabled, r.match?.type, r.match?.value,
      r.match?.caseSensitive, r.action?.type, r.action?.value,
      r.sendEnter, r.mode, r.cooldownMs
    ]))
  } catch (e) {
    return String(Date.now())
  }
}

export function createTriggerManager ({ attachAddon, send, getTriggers, onFire }: TriggerManagerOptions = {}) {
  const engine = new TriggerEngine({ send, onFire })
  let lastSig = ''
  const sync = () => {
    const rules = getTriggers ? getTriggers() || [] : []
    const sig = signature(rules)
    if (sig !== lastSig) {
      lastSig = sig
      engine.setTriggers(rules)
    }
  }
  sync()
  let disposeTap: (() => void) | null = null
  if (attachAddon && typeof attachAddon.addDataTap === 'function') {
    disposeTap = attachAddon.addDataTap((str) => {
      try {
        sync()
        engine.push(str, attachAddon.socket?.moving)
      } catch (e) {
        console.error('[trigger-manager]', e)
      }
    })
  }
  return {
    engine,
    refresh () {
      try {
        lastSig = ''
        sync()
      } catch (e) {
        console.error('[trigger-manager] refresh failed', e)
      }
    },
    dispose () {
      if (disposeTap) {
        disposeTap()
        disposeTap = null
      }
      engine.dispose()
    }
  }
}

export { TriggerEngine }
export { stripAnsi, normalizeCR, createAnsiDecoder } from './strip-ansi.ts'
export { expandControlChars } from './keys.ts'
