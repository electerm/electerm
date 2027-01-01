/**
 * theme related functions
 */

import { exclude } from 'manate'
import {
  settingMap
} from '../common/constants'
import type { DataId, Identified } from '../common/bookmark-types'
import type { ItermThemeSource } from '../types/ipc'
import { convertTheme, type ItermTheme, type StoredTheme, type TerminalTheme } from '../common/terminal-theme'
import {
  defaultTheme,
  defaultThemeLight
} from '../common/theme-defaults'

function itermThemeData (theme: ItermThemeSource): Exclude<ItermThemeSource, string> {
  // Older hosts can still supply the 1.x array of raw theme strings.
  return typeof theme === 'string' ? { text: theme } : theme
}

function parseItermTheme (theme: ItermThemeSource): ItermTheme {
  const data = itermThemeData(theme)
  const obj = convertTheme(data.text)
  const name = obj.name ?? data.name ?? ''
  return {
    ...obj,
    name,
    tags: data.tags || [],
    id: `iterm#${name}`,
    readonly: true,
    type: 'iterm'
  }
}

export default function createTerminalThemeMethods () {
  let catalogRequest: Promise<void> | null = null
  let catalogLoaded = false

  return {
    getTerminalThemes (): StoredTheme[] {
      const t1 = defaultTheme()
      const t2 = defaultThemeLight()
      return [
        t1,
        t2,
        ...window.store.getItems(settingMap.terminalThemes).filter(d => {
          return d && d.id !== t1.id && d.id !== t2.id
        })
      ]
    },

    getActiveTheme (): StoredTheme {
      const { store } = window
      const id = store._config.theme
      return store.getTerminalThemes().find(item => item.id === id) ||
        store.itermThemes.find(item => item.id === id) || defaultTheme()
    },

    setTheme (id: DataId) {
      window.store.updateConfig({
        theme: id
      })
    },

    addTheme (theme: StoredTheme) {
      window.store.addItem(theme, settingMap.terminalThemes)
    },

    editTheme (id: DataId, updates: Partial<TerminalTheme>): void {
      return window.store.editItem(
        id, updates, settingMap.terminalThemes
      )
    },

    delTheme ({ id }: Identified) {
      const { store } = window
      store.delItem({ id }, settingMap.terminalThemes)
      if (store.config.theme === id) store.setTheme(defaultTheme().id)
      if (store.settingItem.id === id) store.setSettingItem(store.getActiveTheme())
      if (store.config.favoriteThemeIds?.includes(id)) {
        store.toggleThemeFavorite(id)
      }
    },

    toggleThemeFavorite (id: DataId) {
      const { store } = window
      const ids = new Set(store.config.favoriteThemeIds)
      if (!ids.delete(id)) ids.add(id)
      store.updateConfig({ favoriteThemeIds: [...ids] })
    },

    getThemeConfig (): TerminalTheme['themeConfig'] {
      return { ...window.store.getEffectiveTheme().themeConfig }
    },

    fixThemes<T extends Identified & Partial<TerminalTheme>> (themes: readonly T[]): T[] {
      return themes.map(t => {
        const d1 = defaultTheme()
        const d2 = defaultThemeLight()
        const isDefaultTheme = t.id === d1.id
        const isDefaultThemeLight = t.id === d2.id
        if (isDefaultTheme) {
          Object.assign(t, d1)
        } else if (isDefaultThemeLight) {
          Object.assign(t, d2)
        } else if (!t.uiThemeConfig) {
          t.uiThemeConfig = d1.uiThemeConfig
        }
        return t
      })
    },

    needsItermTheme (id: unknown): boolean {
      return !catalogLoaded && typeof id === 'string' && id.startsWith('iterm#') &&
        !window.store.itermThemes.some(item => item.id === id)
    },

    async loadActiveItermTheme (): Promise<void> {
      const { store } = window
      const id = store._config.theme
      if (typeof id !== 'string' || !store.needsItermTheme(id)) return
      if (catalogRequest) return catalogRequest
      const list = await window.pre.runGlobalAsync('listItermThemes', id)
      // A newer selection or the full gallery may have arrived during IPC.
      if (catalogLoaded || store._config.theme !== id) return
      // Older hosts ignore the ID and return the whole catalog.
      const selected = list.find(item => {
        const data = itermThemeData(item)
        const name = data.name ?? data.text.match(/^themeName=(.+)$/m)?.[1]
        return 'iterm#' + name === id
      })
      if (selected) store.itermThemes = exclude([parseItermTheme(selected)])
    },

    fetchItermThemes (): Promise<void> {
      catalogRequest ??= window.pre.runGlobalAsync('listItermThemes')
        .then(list => {
          // Track replacement of the list, not every immutable palette and tag.
          window.store.itermThemes = exclude(list.map(parseItermTheme))
          catalogLoaded = true
        })
        .catch(err => {
          catalogRequest = null
          throw err
        })
      return catalogRequest
    }
  }
}
