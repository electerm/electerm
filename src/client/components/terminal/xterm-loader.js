window.xtermAddons = window.xtermAddons || {}

let terminalLoad

export function loadTerminalDependencies (enableTerminalImage = false) {
  return Promise.all([
    loadTerminal(),
    loadFitAddon(),
    loadSerializeAddon(),
    loadSearchAddon(),
    loadLigaturesAddon(),
    loadUnicode11Addon(),
    enableTerminalImage ? loadImageAddon() : null
  ])
}

export function preloadDefaultTerminal (store) {
  if (window.et.isWebApp || !store.hasNodePty) return
  const { initDefaultTabOnStart, restoreSessionOnStart, onStartSessions } = store._config
  if (!initDefaultTabOnStart || restoreSessionOnStart || onStartSessions?.length) return
  // Overlap chunk loading with the desktop handshake. The terminal still
  // awaits its own imports and handles failures before opening the session.
  return Promise.allSettled([loadTerminalDependencies(), loadAttachAddon()])
}

export async function loadTerminal () {
  if (window.xtermAddons.Terminal) return window.xtermAddons.Terminal
  // Concurrent restored sessions must all wait for the stylesheet before
  // opening and measuring the terminal, even when the JS is already cached.
  if (!terminalLoad) {
    terminalLoad = Promise.all([
      import('@xterm/xterm'),
      import('@xterm/xterm/css/xterm.css')
    ]).then(([mod]) => {
      window.xtermAddons.Terminal = mod.Terminal
      return mod.Terminal
    }).finally(() => { terminalLoad = null })
  }
  return terminalLoad
}

export async function loadFitAddon () {
  if (window.xtermAddons.FitAddon) return window.xtermAddons.FitAddon
  const mod = await import('@xterm/addon-fit')
  window.xtermAddons.FitAddon = mod.FitAddon
  return window.xtermAddons.FitAddon
}

export async function loadAttachAddon () {
  if (window.xtermAddons.AttachAddon) return window.xtermAddons.AttachAddon
  const mod = await import('@xterm/addon-attach')
  window.xtermAddons.AttachAddon = mod.AttachAddon
  return window.xtermAddons.AttachAddon
}

export async function loadWebLinksAddon () {
  if (window.xtermAddons.WebLinksAddon) return window.xtermAddons.WebLinksAddon
  const mod = await import('@xterm/addon-web-links')
  window.xtermAddons.WebLinksAddon = mod.WebLinksAddon
  return window.xtermAddons.WebLinksAddon
}

export async function loadWebglAddon () {
  if (window.xtermAddons.WebglAddon) return window.xtermAddons.WebglAddon
  const mod = await import('@xterm/addon-webgl')
  window.xtermAddons.WebglAddon = mod.WebglAddon
  return window.xtermAddons.WebglAddon
}

export async function loadSearchAddon () {
  if (window.xtermAddons.SearchAddon) return window.xtermAddons.SearchAddon
  const mod = await import('@xterm/addon-search')
  window.xtermAddons.SearchAddon = mod.SearchAddon
  return window.xtermAddons.SearchAddon
}

export async function loadLigaturesAddon () {
  if (window.xtermAddons.LigaturesAddon) return window.xtermAddons.LigaturesAddon
  const mod = await import('@xterm/addon-ligatures')
  window.xtermAddons.LigaturesAddon = mod.LigaturesAddon
  return window.xtermAddons.LigaturesAddon
}

export async function loadUnicode11Addon () {
  if (window.xtermAddons.Unicode11Addon) return window.xtermAddons.Unicode11Addon
  const mod = await import('@xterm/addon-unicode11')
  window.xtermAddons.Unicode11Addon = mod.Unicode11Addon
  return window.xtermAddons.Unicode11Addon
}

export async function loadImageAddon () {
  if (window.xtermAddons.ImageAddon) return window.xtermAddons.ImageAddon
  const mod = await import('@xterm/addon-image')
  window.xtermAddons.ImageAddon = mod.ImageAddon
  return window.xtermAddons.ImageAddon
}

export async function loadSerializeAddon () {
  if (window.xtermAddons.SerializeAddon) return window.xtermAddons.SerializeAddon
  const mod = await import('@xterm/addon-serialize')
  window.xtermAddons.SerializeAddon = mod.SerializeAddon
  return window.xtermAddons.SerializeAddon
}

export function getTerminal () {
  return window.xtermAddons.Terminal
}

export function getFitAddon () {
  return window.xtermAddons.FitAddon
}

export function getAttachAddon () {
  return window.xtermAddons.AttachAddon
}

export function getWebLinksAddon () {
  return window.xtermAddons.WebLinksAddon
}

export function getWebglAddon () {
  return window.xtermAddons.WebglAddon
}

export function getSearchAddon () {
  return window.xtermAddons.SearchAddon
}

export function getLigaturesAddon () {
  return window.xtermAddons.LigaturesAddon
}

export function getUnicode11Addon () {
  return window.xtermAddons.Unicode11Addon
}

export function getImageAddon () {
  return window.xtermAddons.ImageAddon
}
