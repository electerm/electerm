import { isPlainObject } from 'lodash-es'
import defaultSettings from '../common/default-setting.js'
import { aiConfigDefaults } from '../components/ai/ai-config-props.js'
import { pageSettings, validateValue, bool, string, strings } from '../components/setting-panel/page-settings.js'

function validSyncSettings (settings) {
  if (!isPlainObject(settings)) return false
  return Object.entries(settings).every(([key, value]) => {
    if (key === 'autoSyncDirection') return ['upload', 'download'].includes(value)
    if (key === 'autoSyncInterval') return Number.isFinite(value) && value >= 0
    if (key === 'lastUpdateTime' || key.endsWith('LastSyncTime')) return Number.isFinite(value)
    if (['autoSync', 'syncEncrypt', 'webdavSkipVerify'].includes(key)) return typeof value === 'boolean'
    return typeof value === 'string'
  })
}

// A settings-only file clears the collections. Check all known values and
// require at least one restorable field, without migrating AI accounts yet.
export function validBackupSettings (config, aiConfigs, hasCollections) {
  const fields = {
    ...pageSettings(),
    pasteWhenContextMenu: bool,
    disableKeywordHighlight: bool,
    zoom: { type: 'number' },
    terminalTimeout: { type: 'number' },
    skipVersion: string,
    favoriteThemeIds: strings
  }
  // A desktop layout can be opened on the web, where this icon is hidden.
  fields.leftSideBarIcons.options.push('remoteHost')
  let recognized = hasCollections
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'number' && !Number.isFinite(value)) return false
    if (key === 'activeAIConfigId') {
      if (value === '' || aiConfigs.some(item => item.id === value)) recognized = true
      continue
    }
    if (Object.hasOwn(aiConfigDefaults, key)) {
      if (config.activeAIConfigId || value == null || value === aiConfigDefaults[key]) continue
      if (key === 'contextLengthAI' ? !Number.isFinite(value) : typeof value !== 'string') return false
    } else if (key === 'syncSetting') {
      if (!validSyncSettings(value)) return false
    } else if (key === 'shortcuts') {
      if (!isPlainObject(value) || !Object.values(value).every(binding => typeof binding === 'string')) return false
    } else if (Object.hasOwn(fields, key)) {
      const field = fields[key]
      // Themes and languages may come from a different installation.
      try {
        validateValue(key, value, typeof field.options === 'function' ? string : field)
      } catch {
        return false
      }
    } else if (Object.hasOwn(defaultSettings, key)) {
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
