// cache class that can set(key, value), get(key), init with limit, so we only
// keep limit items in cache
// we persist cache to local storage, so we can keep cache after restart

import { removeItem, safeGetItem, safeSetItemOnce } from './safe-local-storage.js'
import safeParse from './parse-json-safe.js'

class MapCache {
  constructor (limit, key) {
    this.limit = limit
    this.key = key
    this.cache = new Map()
    this.listeners = new Set()
    this.load()
  }

  subscribe = listener => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSize = () => this.cache.size

  load () {
    const data = safeGetItem(this.key)
    if (data) {
      const arr = safeParse(data, [])
      for (const item of arr) {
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
    for (let i = 0; i < count; i++) this.cache.delete(keys.next().value)
  }

  set (key, value) {
    this.cache.set(key, value)
    if (this.cache.size > this.limit) this.trim()
    this.save()
    this.notify()
  }

  get (key) {
    return this.cache.get(key)
  }

  clear () {
    // Removing the key works even when storage rejects an empty cache write.
    removeItem(this.key)
    this.cache.clear()
    this.notify()
  }
}

export const aiSuggestionsCache = new MapCache(100, 'ai-cmd-suggestion-cache')
