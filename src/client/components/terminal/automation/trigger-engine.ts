// Declarative auto-responder engine (ZOC ZocRespond style).
// Watches a decoded text stream, matches enabled trigger rules and
// fires their send actions. Trigger rules shape:
// {
//   id, name, enabled,
//   match: { type: 'text' | 'regex', value, caseSensitive },
//   action: { type: 'send', value },
//   sendEnter, mode: 'repeat' | 'once' | 'cooldown', cooldownMs
// }
import { normalizeCR, createAnsiDecoder } from './strip-ansi.ts'
import { escapeRegExp, expandControlChars } from './keys.ts'

import type { DataId } from '../../../common/bookmark-types'
import type { TriggerInput } from '../../../store/trigger'

// The renderer normalizes form inputs before a rule reaches the engine.
export type Rule = Omit<TriggerInput, 'cooldownMs'> & { cooldownMs?: number | null }

interface TriggerMatch {
  rule: Rule
  matched: string
}

export interface TriggerOptions {
  send?(payload: string, match: TriggerMatch): void
  maxBuffer?: number
  onFire?: ((event: TriggerMatch & { kind: 'send' | 'notify' }) => void) | null
  now?(): number
}

interface TriggerState {
  signature: string
  startAt: number
  seenEnd: number
  consumedEnd: number
  lastFire: number
  firedOnce: boolean
}

export interface TriggerSnapshot {
  buf: string
  base: number
  carry: string
  rules: [DataId, TriggerState][]
  deferred: [DataId, string][]
}

function buildRegExp (rule: Rule) {
  const { type = 'text', value = '', caseSensitive = false } = rule.match || {}
  if (!value) {
    return null
  }
  try {
    if (type === 'regex') {
      return new RegExp(value, caseSensitive ? '' : 'i')
    }
    return new RegExp(escapeRegExp(value), caseSensitive ? '' : 'i')
  } catch (e) {
    return null
  }
}

export function validateTriggers (list: unknown) {
  const errors: string[] = []
  if (!Array.isArray(list)) {
    return ['triggers must be an array']
  }
  list.forEach((t: TriggerInput | null, i) => {
    if (!t || typeof t !== 'object') {
      errors.push(`#${i}: must be an object`)
      return
    }
    if (!t.match || !t.match.value) {
      errors.push(`#${i} (${t.name || 'unnamed'}): match.value required`)
    } else if (t.match.type === 'regex') {
      try {
        // eslint-disable-next-line no-new
        new RegExp(t.match.value)
      } catch (e) {
        errors.push(`#${i} (${t.name || 'unnamed'}): invalid regex: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (t.mode && !['repeat', 'once', 'cooldown'].includes(t.mode)) {
      errors.push(`#${i} (${t.name || 'unnamed'}): bad mode ${t.mode}`)
    }
  })
  return errors
}

export default class TriggerEngine {
  declare send: TriggerOptions['send']
  declare maxBuffer: number
  declare onFire: TriggerOptions['onFire']
  declare now: () => number
  declare decoder: ReturnType<typeof createAnsiDecoder>
  declare buf: string
  declare base: number
  declare rules: Rule[]
  declare reCache: Map<string, RegExp | null>
  declare ruleState: Map<DataId, TriggerState>
  declare deferred: TriggerSnapshot['deferred']

  constructor ({ send, maxBuffer = 65536, onFire = null, now = Date.now }: TriggerOptions = {}) {
    this.send = send
    this.maxBuffer = maxBuffer
    this.onFire = onFire
    this.now = now
    this.decoder = createAnsiDecoder()
    this.buf = ''
    this.base = 0
    this.rules = []
    this.reCache = new Map()
    this.ruleState = new Map()
    this.deferred = []
  }

  setTriggers (rules: readonly Rule[]) {
    const nextRules: Rule[] = Array.isArray(rules) ? rules.filter(Boolean) : []
    const streamEnd = this.base + this.buf.length
    const nextState = new Map<DataId, TriggerState>()
    nextRules.forEach((rule, index) => {
      const key = this._getRuleKey(rule, index)
      const signature = this._getRuleSignature(rule)
      const previous = this.ruleState.get(key)
      nextState.set(key, previous?.signature === signature
        ? previous
        : {
            signature,
            startAt: streamEnd,
            seenEnd: streamEnd,
            consumedEnd: streamEnd,
            lastFire: 0,
            firedOnce: false
          })
    })
    // A late edit or removal must invalidate any pending action as well.
    this.deferred = this.deferred.filter(([key]) => nextState.has(key) && nextState.get(key) === this.ruleState.get(key))
    this.rules = nextRules
    this.ruleState = nextState
    this.reCache.clear()
  }

  resetOnce (id: DataId | null = null) {
    for (const [key, state] of this.ruleState) {
      if (id == null || key === id) {
        state.firedOnce = false
      }
    }
  }

  _getRuleKey (rule: Rule, index: number) {
    return rule.id || `#${index}`
  }

  _getRuleSignature (rule: Rule) {
    return JSON.stringify([
      rule.enabled,
      rule.match?.type,
      rule.match?.value,
      rule.match?.caseSensitive,
      rule.action?.type,
      rule.action?.value,
      rule.sendEnter,
      rule.mode,
      rule.cooldownMs
    ])
  }

  _getRe (rule: Rule) {
    const key = rule.id + '#' + (rule.match?.type || 'text') + '#' + (rule.match?.value || '') + '#' + (rule.match?.caseSensitive ? 's' : 'i')
    if (!this.reCache.has(key)) {
      this.reCache.set(key, buildRegExp(rule))
    }
    return this.reCache.get(key)
  }

  // Move bounded output and match offsets with the shell, without putting
  // renderer callbacks, compiled expressions or trigger state in tab history.
  getMoveState (): TriggerSnapshot {
    return { buf: this.buf, base: this.base, carry: this.decoder.carry, rules: [...this.ruleState], deferred: this.deferred }
  }

  resumeMove (state?: TriggerSnapshot | null) {
    if (state) {
      this.base = state.base
      this.buf = state.buf
      this.decoder.push(state.carry)
      this.ruleState = new Map(state.rules)
      this.deferred = state.deferred
      // Preserve consumption and cooldown only for unchanged rules.
      this.setTriggers(this.rules)
    }
    if (!this.deferred.length) return
    const rules = new Map(this.rules.map((rule, index) => [this._getRuleKey(rule, index), rule]))
    const pending = this.deferred
    this.deferred = []
    for (const [key, matched] of pending) {
      const rule = rules.get(key)
      if (rule) this._fire(rule, matched)
    }
  }

  push (raw: string, moving = false) {
    if (!raw) {
      return
    }
    const str = normalizeCR(this.decoder.push(raw))
    if (!str) {
      return
    }
    this.buf += str
    if (this.buf.length > this.maxBuffer) {
      const over = this.buf.length - this.maxBuffer
      this.buf = this.buf.slice(over)
      this.base += over
    }
    // Even during suspension, scan each chunk before the next one can
    // evict a match. Only sending the reply needs an attached terminal.
    this._scan(moving)
  }

  _scan (moving: boolean) {
    const now = this.now()
    const streamEnd = this.base + this.buf.length
    this.rules.forEach((rule, index) => {
      if (!rule || rule.enabled === false) {
        return
      }
      const key = this._getRuleKey(rule, index)
      const state = this.ruleState.get(key)
      if (!state) {
        return
      }
      const mode = rule.mode || 'cooldown'
      if (mode === 'once' && state.firedOnce) {
        state.seenEnd = streamEnd
        return
      }
      const re = this._getRe(rule)
      if (!re) {
        state.seenEnd = streamEnd
        return
      }
      const gre = new RegExp(re.source, re.flags.includes('i') ? 'gi' : 'g')
      const previousEnd = state.seenEnd
      // Literal matches only need enough overlap to bridge the latest chunk.
      // Regexes can have arbitrary width, so scan the retained window and use
      // absolute stream positions below to ignore matches already observed.
      if (rule.match?.type !== 'regex') {
        const overlap = Math.max(0, (rule.match?.value || '').length - 1)
        gre.lastIndex = Math.max(0, previousEnd - this.base - overlap)
      }
      let m
      while ((m = gre.exec(this.buf)) !== null) {
        const matchStart = this.base + m.index
        const matchEnd = matchStart + m[0].length
        const isNew = matchEnd > previousEnd &&
          matchStart >= state.startAt &&
          matchStart >= state.consumedEnd
        const cooldown = rule.cooldownMs == null ? 500 : rule.cooldownMs
        const canFire = mode !== 'cooldown' || now - state.lastFire >= cooldown
        if (isNew) {
          // Consume the occurrence even when cooldown suppresses its action.
          // This prevents a greedy regex rooted in old output from growing
          // into later chunks and being mistaken for a fresh match.
          state.consumedEnd = Math.max(state.consumedEnd, matchEnd)
          if (canFire) {
            state.lastFire = now
            if (mode === 'once') state.firedOnce = true
            if (moving) this.deferred.push([key, m[0]])
            else this._fire(rule, m[0])
            if (mode === 'once') break
          }
        }
        if (m[0].length === 0) {
          gre.lastIndex++
        }
        if (gre.lastIndex > this.buf.length) {
          break
        }
      }
      state.seenEnd = streamEnd
    })
  }

  _fire (rule: Rule, matched: string) {
    try {
      const action = rule.action || { type: 'send', value: '' }
      if (action.type === 'send') {
        const text = expandControlChars(action.value || '')
        // default: append \r unless text already ends with \r or \n,
        // unless the user explicitly turned sendEnter off
        const enter = rule.sendEnter !== false
        const payload = enter && !/[\r\n]$/.test(text) ? text + '\r' : text
        this.send?.(payload, { rule, matched })
      }
      this.onFire?.({ rule, matched, kind: action.type || 'send' })
    } catch (e) {
      console.error('[trigger-engine] fire failed', e)
    }
  }

  dispose () {
    this.decoder.reset()
    this.buf = ''
    this.base = 0
    this.rules = []
    this.reCache.clear()
    this.ruleState.clear()
    this.deferred = []
  }
}
