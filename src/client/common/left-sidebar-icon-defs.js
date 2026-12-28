import { terminalRemoteLabel } from './constants'
import defaultSettings from './default-setting.js'

/**
 * customizable icons for the far-left sidebar.
 *
 * `text` is a locale key passed to window.translate. The "about",
 * "hide sidebar" and "file transfer" icons are intentionally excluded —
 * they are always visible / conditionally rendered and not part of the
 * customizable set.
 */
export const leftSidebarIconOptions = [
  { id: 'newBookmark', text: 'newBookmark' },
  { id: 'bookmarks', text: 'bookmarks' },
  { id: 'quickConnect', text: 'quickConnect' },
  { id: 'remoteHost', text: terminalRemoteLabel, desktopOnly: true },
  { id: 'terminalThemes', text: 'terminalThemes' },
  { id: 'setting', text: 'setting' },
  { id: 'settingSync', text: 'settingSync' },
  { id: 'widgets', text: 'widgets' }
].filter(icon => !icon.desktopOnly || !window.et.isWebApp)

// valid ids, for sanitizing persisted/synced config
export const leftSidebarIconIds = new Set(leftSidebarIconOptions.map(o => o.id))

/**
 * returns a clean, ordered list of icon ids from a possibly-untrusted value:
 * unknown ids dropped, missing default ids left to the user's choice.
 */
export function normalizeLeftSideBarIcons (value) {
  const defaults = defaultSettings.leftSideBarIcons
  if (!Array.isArray(value) || !value.length) {
    value = defaults
  }
  // The web client shares the desktop defaults but cannot host a session.
  if (window.et.isWebApp && value.length === defaults.length && defaults.every((id, i) => id === value[i])) {
    return defaults.map(id => id === 'remoteHost' ? 'terminalThemes' : id)
  }
  return value.filter(id => leftSidebarIconIds.has(id))
}
