// cache class that can set(key, value), get(key), init with limit, so we only
// keep limit items in cache
// we persist cache to local storage, so we can keep cache after restart

import { removeItem, safeGetItem, safeSetItemOnce } from './safe-local-storage.ts'
import safeParse from './parse-json-safe.ts'

class MapCache<T> {
  declare readonly limit: number
  declare readonly key: string
  // Persisted arrays may predate the current item type.
  declare readonly cache: Map<string, unknown[]>
  declare readonly listeners: Set<() => void>

  constructor (limit: number, key: string) {
    this.limit = limit
    this.key = key
    this.cache = new Map()
    this.listeners = new Set()
    this.load()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSize = () => this.cache.size

  load () {
    const data = safeGetItem(this.key)
    if (data) {
      const arr = safeParse(data, [])
      if (!Array.isArray(arr)) return
      for (const item of arr) {
        if (typeof item?.key !== 'string' || !Array.isArray(item.value)) continue
        this.cache.set(item.key, item.value)
      }
      if (this.cache.size > this.limit) {
        this.trim()
        this.save()
      }
    }
  }

  save () {
    const arr = []
    for (const [key, value] of this.cache) {
      arr.push({
        key,
        value
      })
    }
    const data = JSON.stringify(arr)
    try {
      safeSetItemOnce(this.key, data)
    } catch {
      // Keep suggestions in memory if the write fails, including during
      // startup when encrypting a trimmed legacy cache can increase its size.
    }
  }

  notify () {
    for (const listener of this.listeners) listener()
  }

  trim () {
    // Evict the oldest 20 entries, or more for a previously oversized cache.
    const count = Math.max(20, this.cache.size - this.limit)
    const keys = this.cache.keys()
    for (let i = 0; i < count; i++) {
      const next = keys.next()
      if (next.done) break
      this.cache.delete(next.value)
    }
  }

  set (key: string, value: T[]) {
    this.cache.set(key, value)
    if (this.cache.size > this.limit) this.trim()
    this.save()
    this.notify()
  }

  get (key: string) {
    return this.cache.get(key)
  }

  clear () {
    // Removing the key works even when storage rejects an empty cache write.
    removeItem(this.key)
    this.cache.clear()
    this.notify()
  }
}

export interface CommandSuggestion {
  command: string
  type: 'AI'
}

export const aiSuggestionsCache = new MapCache<CommandSuggestion>(100, 'ai-cmd-suggestion-cache')
