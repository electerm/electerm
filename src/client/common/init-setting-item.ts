import type { NewAIConfig } from '../types/platform'
import type { SettingName } from './db-names'
import { newBookmarkIdPrefix } from './constants/bookmark.ts'
import { settingCommonId } from './constants/settings.ts'
import { buildNewTheme } from './terminal-theme.ts'

const e = window.translate

// Create fresh values on demand, after the store and translations are ready.
const drafts = {
  bookmarks: () => ({ id: newBookmarkIdPrefix + ':' + Date.now(), title: '' }),
  setting: () => ({ id: settingCommonId, title: e('common') }),
  terminalThemes: () => buildNewTheme(),
  aiConfigs: (): NewAIConfig => window.store.newAIConfig(),
  quickCommands: () => ({ id: '', name: e('newQuickCommand') }),
  triggers: () => ({ id: '', name: e('triggers') }),
  profiles: () => ({ id: '', name: e('profiles') }),
  widgets: () => ({ id: '', name: e('widgets') }),
  workspaces: () => ({
    id: '',
    name: e('workspaces'),
    layout: 'default',
    tabsByBatch: {}
  })
} satisfies Partial<Record<SettingName, () => object>>

type InitialItem<T, Tab> = Tab extends keyof typeof drafts
  ? ReturnType<typeof drafts[Tab]>
  : Tab extends undefined ? T | Record<string, undefined> : undefined

export default function initSettingItem<Rows extends readonly (object | string)[], Tab extends SettingName | undefined> (
  arr: Rows, tab: Tab
): InitialItem<Rows[number], Tab> {
  // The legacy history tab is absent from settingMap, so its key is undefined.
  if (tab === undefined) return (arr[0] || {}) as InitialItem<Rows[number], Tab>
  const factories: Partial<Record<SettingName, () => object>> = drafts
  const item = Object.hasOwn(factories, tab) ? factories[tab]?.() : undefined
  return item as InitialItem<Rows[number], Tab>
}
