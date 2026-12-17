import { useEffect, useRef, useSyncExternalStore } from 'react'

const key = 'sftp.transferPanel'
const listeners = new Set()
let anchor = ''
let prefs = { autoOpen: true, delay: 5, width: 680, height: null }
try {
  const saved = JSON.parse(window.localStorage.getItem(key))
  if (saved) prefs = { ...prefs, ...saved }
} catch {}

function subscribe (notify) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function useTransferPreferences () {
  return useSyncExternalStore(subscribe, () => prefs)
}

export function setTransferPreferences (patch) {
  prefs = { ...prefs, ...patch }
  try { window.localStorage.setItem(key, JSON.stringify(prefs)) } catch {}
  listeners.forEach(notify => notify())
}

// A short upload can finish before the popover's first paint. Keep its
// result for this opening only, outside the executable queue and history.
let results = []

export function reportUpload (item) {
  if (!anchor || item.typeFrom !== 'local' || item.typeTo !== 'remote') return
  results = [item, ...results.slice(0, 29)]
  listeners.forEach(notify => notify())
}

export function useUploadResults () {
  return useSyncExternalStore(subscribe, () => results)
}

function show (next) {
  if (!next || !anchor) results = []
  anchor = next
  listeners.forEach(notify => notify())
}

export function showDroppedUpload () {
  if (!prefs.autoOpen) return
  results = []
  window.store.handleTransferTab('transfer')
  show(window.store.inActiveFileManager ? 'footer' : 'sidebar')
}

// Both triggers share one panel. A manual visit to an already empty queue
// should stay open. Switching to history cancels a pending close.
export function useTransferPanel (location, count, tab) {
  const open = useSyncExternalStore(subscribe, () => anchor === location)
  const { delay, width, height } = useTransferPreferences()
  const lastResult = useUploadResults()[0]
  const armed = useRef(false)
  useEffect(() => {
    if (!open || tab !== 'transfer') {
      armed.current = false
    } else if (count) {
      armed.current = true
    } else if ((armed.current || lastResult) && delay > 0) {
      const timer = setTimeout(() => {
        if (anchor === location && !window.store.transferCount && window.store.transferTab === 'transfer') show('')
      }, delay * 1000)
      return () => clearTimeout(timer)
    }
  }, [open, count, tab, delay, location, lastResult])
  useEffect(() => () => {
    if (anchor === location) show('')
  }, [location])

  return {
    open,
    setOpen: value => {
      // The upload is still active while its overwrite or sudo dialog is open.
      if (!value && count && document.querySelector('.sudo-upload, .confirms-content-wrap')) return
      if (value || anchor === location) show(value ? location : '')
    },
    styles: {
      root: {
        '--panel-width': Math.max(680, width) + 'px',
        '--panel-height': height ? Math.max(235, height) + 'px' : undefined
      }
    }
  }
}
