import type { IpcBridge, PlatformConstants } from '../types/ipc'
import type { Preload } from '../types/platform'

// The desktop entry loads this module after Electron exposes its bridge.
const {
  runSync,
  ipcOnEvent,
  ipcOffEvent,
  runGlobalAsync,
  getZoomFactor,
  setZoomFactor
} = window.api as IpcBridge

// The IPC reply carries versions as JSON. Only this field changes in place.
const props: PlatformConstants & { versions: string | Preload['versions'] } = runSync('getConstants')
props.versions = JSON.parse(props.versions as string)

window.pre = {
  requireAuth: runSync('shouldAuth'),
  readClipboard: () => {
    return runSync('readClipboard')
  },

  writeClipboard: str => {
    return runSync('writeClipboard', str)
  },

  resolve: (...args) => runSync('resolve', ...args),
  join: (...args) => runSync('join', ...args),
  basename: (...args) => runSync('basename', ...args),
  showItemInFolder: (href) => runSync('showItemInFolder', href),
  ...props as PlatformConstants & Pick<Preload, 'versions'>,
  ipcOnEvent,
  ipcOffEvent,

  getZoomFactor,
  setZoomFactor,
  openExternal: (url) => runSync('openExternal', url),

  osInfo: () => runSync('osInfo'),
  runGlobalAsync,
  runSync
}

const path = {
  resolve: window.pre.resolve,
  join: window.pre.join,
  basename: window.pre.basename
}

window.reqs = {
  path
}

function require (name: keyof typeof window.reqs) {
  return window.reqs[name]
}

require.resolve = (name: string) => name

window.require = require
