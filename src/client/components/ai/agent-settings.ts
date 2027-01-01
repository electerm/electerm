import { isMacJs, syncDataMaps } from '../../common/constants'
import { isSettingAvailable, syncDirectionOptions, syncIntervalOptions } from '../../common/setting-options'
import { pendingTermOfUse } from '../../common/term-of-use'
import dangerousSessionFields from '../../common/dangerous-session-fields'
import { bool, string, strings, select, namedOptions, pageSettings, resolveField, validateValue, type SettingField } from '../setting-panel/page-settings'
import { applySettingsPatch } from '../setting-panel/settings-patch'
import { isShortcutTaken, shortcutDefinitions, shortcutPlatform } from '../shortcuts/shortcut-utils'
import { readNativeKeyLayout } from '../shortcuts/native-hotkey'
import { normalizeShortcut } from '../shortcuts/get-key-char'
import type { ClientStore, SyncSettings } from '../../types/platform'

interface AgentField extends SettingField {
  credentialFreeUrl?: boolean
  save?(value: unknown): void | Promise<void>
}

type Catalog = Record<string, AgentField>
type SettingInput = { key?: unknown, value?: unknown }

function shortcutSettings (store: ClientStore): Catalog {
  const editable = shortcutDefinitions.filter(s => !s.readonly && !s.hidden && !(isMacJs && s.skipMac))
  return Object.fromEntries(editable.map(s => {
    const key = s.name + '_' + shortcutPlatform
    return ['shortcut.' + s.name, {
      ...(s.options ? select(s.options) : string),
      description: s.options
        ? 'Choose the shortcut for tabs 1 through 9. Empty string disables it.'
        : 'Use a key combination such as ctrl+shift+k or ctrl+ArrowLeft. Empty string restores the default.',
      async save (value: string) {
        const shortcut = s.options ? value : normalizeShortcut(value)
        if (shortcut === undefined) {
          throw new Error('Unknown shortcut key or modifier')
        }
        const layout = await readNativeKeyLayout()
        const effective = s.options ? shortcut : shortcut || s[shortcutPlatform]
        if (isShortcutTaken(effective, layout, { bindingName: key })) {
          throw new Error(window.translate('shortcutAlreadyExists'))
        }
        store.updateConfig({ shortcuts: { ...store.config.shortcuts, [key]: shortcut } })
      }
    }]
  }))
}

function syncSettings (store: ClientStore, e: typeof window.translate): Catalog {
  if (pendingTermOfUse('sync')) return {}
  const settings: Catalog = {
    dataSyncSelected: {
      ...strings,
      options: Object.keys(syncDataMaps),
      save: (values: string[]) => store.setConfig({ dataSyncSelected: values.join(',') })
    },
    autoSync: bool,
    autoSyncInterval: { type: 'number', options: syncIntervalOptions(e) },
    autoSyncDirection: select(syncDirectionOptions(e))
  }
  for (const key of ['autoSync', 'autoSyncInterval', 'autoSyncDirection'] as const) {
    settings[key] = {
      ...settings[key],
      async save (value: Required<SyncSettings>[typeof key]) {
        await store.updateSyncSetting({ [key]: value })
        if (store.config.syncSetting?.[key] !== value) throw new Error('Sync setting was not saved')
      }
    }
  }
  return settings
}

// Only explicit settings-page fields are writable. Dynamic choices are resolved
// for the requested field, so looking up a language never sends bookmarks or fonts.
function editableSettings (): Catalog {
  const { store, translate: e } = window
  const pages: Catalog = pageSettings()
  delete pages.onStartSessions
  // The user may pick their own shell on the settings page; an agent must not,
  // or one injected tool call chooses what every later local tab spawns.
  for (const key of dangerousSessionFields) delete pages[key]
  return {
    ...pages,
    proxy: { ...string, credentialFreeUrl: true },
    startupBookmarks: {
      ...strings,
      options: () => store.bookmarks.map(b => ({ value: b.id, label: b.title || b.id })),
      save: (v: string[]) => store.setConfig({ onStartSessions: v })
    },
    startupWorkspace: {
      ...select(() => namedOptions(store.workspaces)), save: (v: string) => store.setConfig({ onStartSessions: v })
    },
    activeAIConfigId: {
      ...select(() => store.aiConfigs.map(c => ({ value: c.id, label: c.nameAI || c.modelAI || c.id }))),
      save: (v: string) => store.applyAIConfig(v)
    },
    aiAutoCompress: { ...bool, save: (v: boolean) => store.setAiAutoCompress(v) },
    ...shortcutSettings(store),
    ...syncSettings(store, e)
  }
}

function checkKey (catalog: Catalog, key: unknown): asserts key is string {
  if (typeof key !== 'string' || !Object.hasOwn(catalog, key) || !isSettingAvailable(key)) {
    throw new Error('Unknown or unavailable setting')
  }
}

const themePageSize = 20

export function listSettings ({ key, query, appearance, offset = 0 }: {
  key?: unknown
  query?: unknown
  appearance?: unknown
  offset?: unknown
}) {
  if (key !== 'theme' && (query !== undefined || appearance !== undefined || offset !== 0)) {
    throw new Error('Search and pagination are available for the theme setting')
  }
  const catalog = editableSettings()
  if (key === undefined) return Object.keys(catalog).filter(isSettingAvailable)
  checkKey(catalog, key)
  const { save, ...details } = resolveField(catalog[key])
  if (key !== 'theme') return { key, ...details }
  if (query !== undefined && typeof query !== 'string') throw new Error('Expected a theme search string')
  if (appearance !== undefined && appearance !== 'dark' && appearance !== 'light') throw new Error('Expected dark or light appearance')
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Expected a non-negative integer offset')

  const search = (query || '').trim().toLowerCase()
  const matches = (details.options ?? []).filter(option =>
    typeof option !== 'string' &&
    (!appearance || option.appearance === appearance) &&
    (!search || String(option.label).toLowerCase().includes(search) || String(option.value).toLowerCase().includes(search))
  )
  const options = matches.slice(offset, offset + themePageSize)
  const end = offset + options.length
  return {
    key,
    ...details,
    options,
    total: matches.length,
    ...(end < matches.length && { nextOffset: end })
  }
}

function checkedSetting ({ key, value }: SettingInput) {
  const catalog = editableSettings()
  checkKey(catalog, key)
  const field = resolveField(catalog[key])
  validateValue(key, value, field)
  if (field.credentialFreeUrl && typeof value === 'string' && /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#@]*:[^/?#@]+@/i.test(value.trim())) {
    throw new Error('Use an address without a password')
  }
  return { key, field, value }
}

export function validateSetting (input: SettingInput) {
  return checkedSetting(input).field
}

export async function updateSetting (input: SettingInput) {
  // Options may have changed while the user was reviewing the request.
  const { key, field, value } = checkedSetting(input)
  if (field.save) await field.save(value)
  else await applySettingsPatch(window.store, { [key]: value })
  return { updated: key, reloadRequired: field.reloadRequired, restartRequired: field.restartRequired }
}
