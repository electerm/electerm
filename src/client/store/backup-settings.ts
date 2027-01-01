import { isPlainObject } from 'lodash-es'
import type { Identified } from '../common/bookmark-types'
import defaultSettings from '../common/default-setting.ts'
import { getRightClickBehavior } from '../common/right-click-behavior.ts'
import { aiConfigDefaults } from '../components/ai/ai-config-props.ts'
import { pageSettings, validateValue, bool, string, type SettingField } from '../components/setting-panel/page-settings.ts'

export function isPlainRecord (value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

function hasOwn<T extends object> (defaults: T, key: string): key is string & keyof T {
  return Object.hasOwn(defaults, key)
}

// Upgrade the parsed file before checking it against today's settings UI.
export function upgradeBackupSettings (config: Record<string, unknown>) {
  if (config.rendererType === 'canvas') config.rendererType = 'dom'
  if (Array.isArray(config.leftSideBarIcons)) {
    config.leftSideBarIcons = config.leftSideBarIcons.filter(id => id !== 'transferList')
  }
  if (typeof config.pasteWhenContextMenu === 'boolean') {
    config.rightClickBehavior = getRightClickBehavior(config)
    delete config.pasteWhenContextMenu
  }
  // The old keyword editor saved a color before the user entered a pattern.
  if (Array.isArray(config.keywords)) {
    for (const rule of config.keywords) {
      if (isPlainRecord(rule) && Object.hasOwn(rule, 'color') && !Object.hasOwn(rule, 'keyword')) rule.keyword = ''
    }
  }
}

// Older backups can refer to distinct rows by e.g. 42 and "42".
function isRowId (id: unknown) {
  return typeof id === 'string' || (Number.isFinite(id) && id !== 0)
}

function validSyncSettings (settings: unknown) {
  if (!isPlainRecord(settings)) return false
  return Object.entries(settings).every(([key, value]) => {
    if (key === 'autoSyncDirection') return value === 'upload' || value === 'download'
    if (key === 'autoSyncInterval') return typeof value === 'number' && Number.isFinite(value) && value >= 0
    if (key === 'lastUpdateTime' || key.endsWith('LastSyncTime')) return Number.isFinite(value)
    if (['autoSync', 'syncEncrypt', 'webdavSkipVerify'].includes(key)) return typeof value === 'boolean'
    return typeof value === 'string'
  })
}

// A settings-only file clears the collections. Check all known values and
// require at least one restorable field, without migrating AI accounts yet.
export function validBackupSettings (config: unknown, aiConfigs: readonly Identified[], hasCollections: boolean) {
  if (!isPlainRecord(config)) return false
  const pages = pageSettings()
  // A desktop layout can be opened on the web, where this icon is hidden.
  pages.leftSideBarIcons.options.push('remoteHost')
  const fields: Record<string, SettingField> = {
    ...pages,
    disableKeywordHighlight: bool,
    zoom: { type: 'number' },
    terminalTimeout: { type: 'number' },
    skipVersion: string
  }
  let recognized = hasCollections
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'number' && !Number.isFinite(value)) return false
    if (key === 'activeAIConfigId') {
      if (value === '' || aiConfigs.some(item => item.id === value)) recognized = true
      continue
    }
    if (hasOwn(aiConfigDefaults, key)) {
      if (config.activeAIConfigId || value == null || value === aiConfigDefaults[key]) continue
      if (key === 'contextLengthAI' ? !Number.isFinite(value) : typeof value !== 'string') return false
    } else if (key === 'syncSetting') {
      if (!validSyncSettings(value)) return false
    } else if (key === 'shortcuts') {
      if (!isPlainRecord(value) || !Object.values(value).every(binding => typeof binding === 'string')) return false
    } else if (key === 'favoriteThemeIds' || (key === 'onStartSessions' && Array.isArray(value))) {
      if (!Array.isArray(value) || !value.every(isRowId)) return false
    } else if (key === 'theme') {
      if (!isRowId(value)) return false
    } else if (Object.hasOwn(fields, key)) {
      const field = fields[key]
      // Themes and languages may come from a different installation.
      try {
        validateValue(key, value, typeof field.options === 'function' ? string : field)
      } catch {
        return false
      }
    } else if (hasOwn(defaultSettings, key)) {
      const initial = defaultSettings[key]
      if (Array.isArray(initial)) {
        if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return false
      } else if (typeof initial !== typeof value) return false
    } else {
      // Preserve unknown preferences from other versions, but they cannot
      // establish that an otherwise unrecognized file is a backup.
      continue
    }
    recognized = true
  }
  return recognized
}
