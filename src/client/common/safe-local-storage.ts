import parseJsonSafe from './parse-json-safe.ts'

export const termLSPrefix = 'term:sess:'

type WindowSnapshot = Record<string, string | null>

let windowKeys: ReadonlySet<string> | undefined
let scheduled = false

// A reused origin can have less free space than the previous one. The main
// process still persists these mirrored values, including encrypted sessions.
const overflow = new Map<string, string>()

function readRaw (id: string) {
  return overflow.get(id) ?? window.localStorage.getItem(id)
}

function writeRaw (id: string, value: string) {
  try {
    window.localStorage.setItem(id, value)
    overflow.delete(id)
  } catch (err) {
    if (!windowKeys?.has(id) || !err || typeof err !== 'object' ||
      !('name' in err) || err.name !== 'QuotaExceededError') throw err
    window.localStorage.removeItem(id)
    overflow.set(id, String(value))
  }
}

// Mirror only the window's keys. The workspace is already encrypted here.
// Coalesce changes from the same action, e.g. closing a group of tabs.
function changed (id: string) {
  if (!windowKeys?.has(id) || scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    const snapshot: WindowSnapshot = {}
    // Once initialized, the key set can only be replaced by another set.
    for (const key of windowKeys!) snapshot[key] = readRaw(key)
    window.pre.runGlobalAsync('windowStorage', snapshot).catch(window.store.onError)
  })
}

export function restoreWindowStorage (keys: ReadonlySet<string>, snapshot?: Readonly<WindowSnapshot> | null) {
  windowKeys = keys
  overflow.clear()
  if (!snapshot) return
  // Reclaim space from removed or shrinking entries before growing any.
  const growing: string[] = []
  for (const key of keys) {
    const value = snapshot[key]
    if (value === null) window.localStorage.removeItem(key)
    else if (typeof value === 'string') {
      const old = window.localStorage.getItem(key)
      if (old === value) continue
      if (old === null || value.length > old.length) growing.push(key)
      else writeRaw(key, value)
    }
  }
  for (const key of growing) writeRaw(key, snapshot[key]!)
}

export function removeItem (id: string) {
  window.localStorage.removeItem(id)
  overflow.delete(id)
  changed(id)
}

// ─── Encryption helpers ───────────────────────────────────────────────────────

// Prefix that marks a value encrypted by this module.
// Values without this prefix are treated as legacy plaintext.
const ENC_PREFIX = 'enc1:'

let _encKey: string | null = null

function getKey () {
  if (_encKey !== null) return _encKey
  try {
    // window.pre is set by pre.js before the store is used; runSync is synchronous IPC
    _encKey = (window.pre && window.pre.runSync && window.pre.runSync('getStorageKey')) || ''
  } catch (e) {
    _encKey = ''
  }
  return _encKey
}

function encrypt (str: string) {
  if (!str) return str
  const key = getKey()
  if (!key) return str
  const strBytes = new TextEncoder().encode(str)
  const keyBytes = new TextEncoder().encode(key)
  const out = new Uint8Array(strBytes.length)
  for (let i = 0; i < strBytes.length; i++) {
    out[i] = strBytes[i] ^ keyBytes[i % keyBytes.length]
  }
  let binary = ''
  for (let i = 0; i < out.length; i++) {
    binary += String.fromCharCode(out[i])
  }
  return ENC_PREFIX + btoa(binary)
}

function decrypt (str: string) {
  if (!str || !str.startsWith(ENC_PREFIX)) return str
  const key = getKey()
  if (!key) return str
  try {
    const binary = atob(str.slice(ENC_PREFIX.length))
    const keyBytes = new TextEncoder().encode(key)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i) ^ keyBytes[i % keyBytes.length]
    }
    return new TextDecoder().decode(out)
  } catch (e) {
    return str
  }
}

// ─── Internal helper ─────────────────────────────────────────────────────────

function clear () {
  const keys = Object.keys(window.localStorage)
  for (const key of keys) {
    if (key.startsWith(termLSPrefix)) {
      window.localStorage.removeItem(key)
    }
  }
}

// ─── Original (plain) functions ──────────────────────────────────────────────

export function setItem (id: string, value: string | number) {
  const str = String(value)
  try {
    writeRaw(id, str)
  } catch (e) {
    console.log(e)
    console.log('maybe local storage full, lets reset')
    clear()
    writeRaw(id, str)
  }
  changed(id)
}

export function getItem (id: string) {
  return readRaw(id) || ''
}

export function getItemJSON (id: string, defaultValue?: unknown): unknown {
  const str = getItem(id)
  const r = parseJsonSafe(str)
  if (typeof r === 'string') {
    return defaultValue
  }
  return r || defaultValue
}

export function setItemJSON (id: string, obj: unknown) {
  const str = JSON.stringify(obj)
  return setItem(id, str)
}

// ─── Safe (encrypted) functions ──────────────────────────────────────────────

// Write without evicting terminal sessions. Callers with their own quota
// policy can recover by discarding only their own entries.
export function safeSetItemOnce (id: string, str: string) {
  writeRaw(id, window.et.isWebApp ? str : encrypt(str))
  changed(id)
}

export function safeSetItem (id: string, str: string) {
  try {
    safeSetItemOnce(id, str)
  } catch (e) {
    console.log(e)
    console.log('maybe local storage full, lets reset')
    clear()
    safeSetItemOnce(id, str)
  }
}

export function safeGetItem (id: string) {
  if (window.et.isWebApp) {
    return getItem(id)
  }
  return decrypt(getItem(id))
}

export function safeGetItemJSON (id: string, defaultValue?: unknown): unknown {
  if (window.et.isWebApp) {
    return getItemJSON(id, defaultValue)
  }
  const str = decrypt(getItem(id))
  const r = parseJsonSafe(str)
  if (typeof r === 'string') {
    return defaultValue
  }
  return r || defaultValue
}

export function safeSetItemJSON (id: string, obj: unknown) {
  if (window.et.isWebApp) {
    return setItemJSON(id, obj)
  }
  const str = JSON.stringify(obj)
  return safeSetItem(id, str)
}
