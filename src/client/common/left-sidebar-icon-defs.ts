import { terminalRemoteLabel } from './constants/connection.ts'
import defaultSettings from './default-setting.ts'

/**
 * customizable icons for the far-left sidebar.
 *
 * `text` is a locale key passed to window.translate. The "about",
 * "hide sidebar" and "file transfer" icons are intentionally excluded —
 * they are always visible / conditionally rendered and not part of the
 * customizable set.
 */
const icons = [
  { id: 'newBookmark', text: 'newBookmark' },
  { id: 'bookmarks', text: 'bookmarks' },
  { id: 'quickConnect', text: 'quickConnect' },
  { id: 'remoteHost', text: terminalRemoteLabel, desktopOnly: true },
  { id: 'terminalThemes', text: 'terminalThemes' },
  { id: 'setting', text: 'setting' },
  { id: 'settingSync', text: 'settingSync' },
  { id: 'widgets', text: 'widgets' }
] as const

export const leftSidebarIconOptions = icons.filter(icon => !('desktopOnly' in icon) || !window.et.isWebApp)

// valid ids, for sanitizing persisted/synced config
export const leftSidebarIconIds: ReadonlySet<string> = new Set(leftSidebarIconOptions.map(o => o.id))

/**
 * returns a clean, ordered list of icon ids from a possibly-untrusted value:
 * unknown ids dropped, missing default ids left to the user's choice.
 */
export function normalizeLeftSideBarIcons (value?: unknown) {
  const defaults = defaultSettings.leftSideBarIcons
  const ids: readonly unknown[] = Array.isArray(value) && value.length ? value : defaults
  // The web client shares the desktop defaults but cannot host a session.
  if (window.et.isWebApp && ids.length === defaults.length && defaults.every((id, i) => id === ids[i])) {
    return defaults.map(id => id === 'remoteHost' ? 'terminalThemes' : id)
  }
  return ids.filter((id): id is string => typeof id === 'string' && leftSidebarIconIds.has(id))
}
