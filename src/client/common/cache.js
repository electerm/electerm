// cache class that can set(key, value), get(key), init with limit, so we only
// keep limit items in cache
// we persist cache to local storage, so we can keep cache after restart

import { safeGetItem, safeSetItem } from './safe-local-storage.js'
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
    safeSetItem(this.key, JSON.stringify(arr))
    for (const listener of this.listeners) listener()
  }

  set (key, value) {
    this.cache.set(key, value)
    if (this.cache.size > this.limit) {
      // Delete oldest 20 items when cache exceeds limit
      const values = Array.from(this.cache.values())
      for (let i = 0; i < 20 && i < values.length; i++) {
        this.cache.delete(values[i])
      }
    }
    this.save()
  }

  get (key) {
    return this.cache.get(key)
  }

  clear () {
    this.cache.clear()
    this.save()
  }
}

export const aiSuggestionsCache = new MapCache(100, 'ai-cmd-suggestion-cache')
