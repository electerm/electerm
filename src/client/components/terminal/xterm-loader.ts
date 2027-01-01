import type { ClientStore } from '../../types/platform'

// Keep the constructors optional until their individual lazy chunks resolve.
interface XtermAddons {
  Terminal?: typeof import('@xterm/xterm').Terminal
  FitAddon?: typeof import('@xterm/addon-fit').FitAddon
  AttachAddon?: typeof import('@xterm/addon-attach').AttachAddon
  WebLinksAddon?: typeof import('@xterm/addon-web-links').WebLinksAddon
  WebglAddon?: typeof import('@xterm/addon-webgl').WebglAddon
  SearchAddon?: typeof import('@xterm/addon-search').SearchAddon
  LigaturesAddon?: typeof import('@xterm/addon-ligatures').LigaturesAddon
  Unicode11Addon?: typeof import('@xterm/addon-unicode11').Unicode11Addon
  ImageAddon?: typeof import('@xterm/addon-image').ImageAddon
  SerializeAddon?: typeof import('@xterm/addon-serialize').SerializeAddon
}

declare global {
  export interface Window {
    xtermAddons: XtermAddons
  }
}

window.xtermAddons = window.xtermAddons || {}

let terminalStyles: Promise<unknown> | undefined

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

export function preloadDefaultTerminal (store: Pick<ClientStore, 'hasNodePty' | '_config'>) {
  if (window.et.isWebApp || !store.hasNodePty) return
  const { initDefaultTabOnStart, restoreSessionOnStart, onStartSessions } = store._config
  if (!initDefaultTabOnStart || restoreSessionOnStart || onStartSessions?.length) return
  // Overlap chunk loading with the desktop handshake. The terminal still
  // awaits its own imports and handles failures before opening the session.
  return Promise.allSettled([loadTerminalDependencies(), loadAttachAddon()])
}

export async function loadTerminal () {
  if (window.xtermAddons.Terminal) return window.xtermAddons.Terminal
  // Share the CSS result with every mount, including a failed preload.
  // Vite skips a second request for the same href even when the first
  // failed, which would let xterm measure and open without its stylesheet.
  terminalStyles ||= import('@xterm/xterm/css/xterm.css')
  const [mod] = await Promise.all([import('@xterm/xterm'), terminalStyles])
  window.xtermAddons.Terminal = mod.Terminal
  return mod.Terminal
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
