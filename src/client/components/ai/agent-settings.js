import { allowedSyncTypes, isMacJs, rendererTypes, syncDataMaps, terminalTypes } from '../../common/constants'
import {
  backspaceModes, backgroundOptions, commonSettingToggles, cursorStyles, isSettingAvailable,
  keywordColors, syncDirectionOptions, syncIntervalOptions, terminalSettingToggles, uiThemes
} from '../../common/setting-options'
import isColorDark from '../../common/is-color-dark'
import { pendingTermOfUse } from '../../common/term-of-use'
import { leftSidebarIconOptions } from '../../common/left-sidebar-icon-defs'
import { terminalDropOptions } from '../../common/terminal-drop-uploads'
import { rightClickBehaviorList } from '../../common/right-click-behavior'
import { saveLanguage } from '../setting-panel/save-language'
import shortcutsDefaults from '../shortcuts/shortcuts-defaults'
import { getKeysTakenData } from '../shortcuts/shortcut-utils'
import { setAgentApprovalMode, setAgentCommandAllowlist, permissionSaveError } from './agent-permission-preferences'
import { agentCommandLimit, canRememberAgentCommand } from './agent-permissions'

const bool = { type: 'boolean' }
const string = { type: 'string' }
const strings = { type: 'array of strings' }
const number = (min, max) => ({ type: 'number', min, max })
const select = options => ({ ...string, options })
const namedOptions = items => items.map(({ id, name }) => ({ value: id, label: name }))

function saveKeywords (keywords) {
  for (const item of keywords) {
    if (!item || typeof item.keyword !== 'string' || !keywordColors.includes(item.color) ||
        Object.keys(item).some(k => k !== 'keyword' && k !== 'color')) {
      throw new Error('Each keyword needs a regular expression and a listed color')
    }
    // Match the expression compiled by the keyword editor.
    RegExp(`(${item.keyword})`, 'gi')
  }
  window.store.setConfig({ keywords })
}

function shortcutSettings (store) {
  const platform = isMacJs ? 'shortcutMac' : 'shortcut'
  const editable = shortcutsDefaults().filter(s => !s.readonly && !s.hidden && !(isMacJs && s.skipMac))
  return Object.fromEntries(editable.map(s => {
    const key = s.name + '_' + platform
    return ['shortcut.' + s.name, {
      ...string,
      description: 'Use lowercase modifiers in ctrl, meta, shift, alt order, e.g. ctrl+shift+k. Empty string restores the default.',
      save (value) {
        const shortcuts = store.config.shortcuts || {}
        if (value && value !== (shortcuts[key] || s[platform])) {
          const combo = /^(?=.+\+)(?:ctrl\+)?(?:meta\+)?(?:shift\+)?(?:alt\+)?(?:[^\s,+]+|\+)$/.test(value)
          if (!combo || value !== value.toLowerCase() || getKeysTakenData()[value]) {
            throw new Error('Invalid shortcut or shortcut already in use')
          }
        }
        store.updateConfig({ shortcuts: { ...shortcuts, [key]: value } })
      }
    }]
  }))
}

function syncSettings (store, e) {
  if (pendingTermOfUse('sync')) return {}
  const types = allowedSyncTypes()
  const settings = {
    syncType: { ...select(types), save: v => { store.syncType = v } },
    dataSyncSelected: {
      ...strings,
      options: Object.keys(syncDataMaps),
      save: values => store.setConfig({ dataSyncSelected: values.join(',') })
    },
    autoSync: bool,
    autoSyncInterval: { type: 'number', options: syncIntervalOptions(e) },
    autoSyncDirection: select(syncDirectionOptions(e))
  }
  for (const key of ['autoSync', 'autoSyncInterval', 'autoSyncDirection']) {
    settings[key] = {
      ...settings[key],
      async save (value) {
        await store.updateSyncSetting({ [key]: value })
        if (store.config.syncSetting[key] !== value) throw new Error('Sync setting was not saved')
      }
    }
  }
  for (const provider of types) {
    const fields = { Proxy: { ...string, credentialFreeUrl: true, maxLength: 200 } }
    if (provider !== 'cloud' && provider !== 'webdav') fields.GistId = { ...string, maxLength: 100 }
    if (provider === 'custom') fields.ApiUrl = { ...string, credentialFreeUrl: true, maxLength: 200 }
    if (provider === 'webdav') {
      fields.ServerUrl = { ...string, credentialFreeUrl: true, maxLength: 500 }
      fields.Username = { ...string, maxLength: 200 }
      fields.SkipVerify = bool
    }
    for (const [suffix, field] of Object.entries(fields)) {
      const key = provider + suffix
      settings[key] = {
        ...field,
        // The sync form submits credentials along with these fields. A single-field
        // edit must preserve all existing credentials, including the gist password.
        save: v => store.setConfig({ syncSetting: { ...store.config.syncSetting, [key]: v } })
      }
    }
  }
  return settings
}

// Only explicit settings-page fields are writable. Dynamic choices are resolved
// for the requested field, so looking up a language never sends bookmarks or fonts.
function editableSettings () {
  const { store, et, translate: e } = window
  const toggles = [
    ...commonSettingToggles, ...terminalSettingToggles, 'enableGlobalProxy', 'restoreSessionOnStart',
    'initDefaultTabOnStart', 'saveTerminalLogToFile', 'addTimeStampToTermLog',
    'terminalBackgroundCoverMode', 'remoteMonitorBarEnabled'
  ]
  const textFields = [
    'customCss', 'keyword2FA', 'execWindows', 'execLinux', 'execMac', 'startDirectoryLocal',
    'terminalWordSeparator', 'shiftEnterMode', 'terminalBackgroundTextColor'
  ]
  const font = { ...string, description: 'Comma-separated font families', suggestions: () => et.fonts || [] }
  return {
    ...Object.fromEntries(toggles.map(k => [k, bool])),
    ...Object.fromEntries(textFields.map(k => [k, string])),
    proxy: { ...string, credentialFreeUrl: true },
    useSystemTitleBar: { ...bool, restartRequired: true },
    language: {
      ...select(() => namedOptions(et.langs)),
      description: 'Application interface language. Reload to apply.',
      reloadRequired: true,
      save: saveLanguage
    },
    theme: {
      ...select(() => uiThemes(store).map(({ id, name, uiThemeConfig }) => ({
        value: id,
        label: name,
        appearance: isColorDark(uiThemeConfig.main) ? 'dark' : 'light'
      }))),
      description: 'Color theme. Appearance describes the application UI background.',
      save: v => store.setTheme(v)
    },
    leftSideBarIcons: {
      ...strings,
      options: leftSidebarIconOptions.map(o => ({ value: o.id, label: e(o.text) }))
    },
    startupBookmarks: {
      ...strings,
      options: () => store.bookmarks.map(b => ({ value: b.id, label: b.title || b.id })),
      save: v => store.setConfig({ onStartSessions: v })
    },
    startupWorkspace: {
      ...select(() => namedOptions(store.workspaces)), save: v => store.setConfig({ onStartSessions: v })
    },
    disableConnectionHistory: {
      ...bool,
      save (value) {
        if (value) store.history = []
        store.setConfig({ disableConnectionHistory: value })
      }
    },
    hotkey: {
      ...string,
      description: 'Global Electron accelerator such as Control+2. Empty string clears it.',
      async save (hotkey) {
        if (!await window.pre.runGlobalAsync('changeHotkey', hotkey)) throw new Error(e('hotkeyNotOk'))
        store.setConfig({ hotkey })
      }
    },
    execWindowsArgs: strings,
    execLinuxArgs: strings,
    execMacArgs: strings,
    sshReadyTimeout: { ...number(100), description: 'SSH connection timeout in milliseconds' },
    keepaliveInterval: { ...number(0, 20000000), description: 'SSH keepalive interval in milliseconds' },
    opacity: number(0, 1),
    scrollback: number(1000),
    fontSize: number(5),
    fontFamily: font,
    terminalType: { ...string, suggestions: terminalTypes },
    rendererType: {
      ...select(Object.keys(rendererTypes)),
      description: 'dom uses HTML elements to draw the terminal. webGL requests GPU rendering.'
    },
    backspaceMode: {
      ...select(backspaceModes),
      description: 'For Backspace, ^? sends DEL (127) and ^H sends BS (8). Shift+Backspace sends the other byte.'
    },
    cursorStyle: select(cursorStyles.map(({ id, title }) => ({ value: id, label: title }))),
    rightClickBehavior: {
      ...select(rightClickBehaviorList.map(value => ({ value, label: e(value) }))),
      description: 'On right-click or long-press, context opens the menu, paste inserts clipboard text and passthrough forwards the event to the terminal.'
    },
    dragDropBehavior: {
      ...select([{ value: 'ask', label: e('ask') }, ...terminalDropOptions(e)]),
      description: 'When files are dropped into an SSH terminal, ask opens the action picker, inputOnly inserts paths and rz/trz commands start a file upload.'
    },
    terminalBackgroundImagePath: {
      ...string,
      description: 'Image URL, local path, or one of the built-in backgrounds',
      suggestions: backgroundOptions(e, true).map(({ value, desc }) => ({ value, label: desc }))
    },
    terminalBackgroundFilterOpacity: number(0, 1),
    terminalBackgroundFilterGrayscale: number(0, 1),
    terminalBackgroundFilterContrast: number(0, 10),
    terminalBackgroundFilterBrightness: number(0, 10),
    terminalBackgroundFilterBlur: number(0, 50),
    terminalBackgroundText: { ...string, maxLength: 500 },
    terminalBackgroundTextSize: number(12, 200),
    terminalBackgroundTextFontFamily: font,
    keywords: {
      type: 'array of objects',
      description: 'Replace keyword highlighting rules. Each object has a keyword (regular expression) and a color.',
      colors: keywordColors,
      save: saveKeywords
    },
    sessionLogPath: {
      ...string,
      async save (sessionLogPath) {
        if (sessionLogPath && !(await window.fs.statCustom(sessionLogPath)).isD) {
          throw new Error('Invalid log folder')
        }
        // fs.constants.W_OK in the filesystem API on the host.
        if (sessionLogPath) await window.fs.access(sessionLogPath, 2)
        store.setConfig({ sessionLogPath })
      }
    },
    activeAIConfigId: {
      ...select(() => store.aiConfigs.map(c => ({ value: c.id, label: c.nameAI || c.modelAI || c.id }))),
      save: v => store.applyAIConfig(v)
    },
    aiAutoCompress: { ...bool, save: v => store.setAiAutoCompress(v) },
    agentApprovalMode: {
      ...select(['manual', 'auto']),
      description: 'manual asks for approval when a tool requires review. auto approves tool calls automatically.',
      save (v) { if (!setAgentApprovalMode(v)) throw new Error(permissionSaveError) }
    },
    agentCommandAllowlist: {
      ...strings,
      description: 'Replace the list of exact shell commands allowed without review',
      save (v) {
        if (v.length > agentCommandLimit || !v.every(canRememberAgentCommand)) throw new Error('Invalid command list')
        if (!setAgentCommandAllowlist(v)) throw new Error(permissionSaveError)
      }
    },
    ...shortcutSettings(store),
    ...syncSettings(store, e)
  }
}

function lookup (catalog, key) {
  if (typeof key !== 'string' || !Object.hasOwn(catalog, key) || !isSettingAvailable(key)) {
    throw new Error('Unknown or unavailable setting')
  }
  const { options, suggestions, ...field } = catalog[key]
  return {
    ...field,
    options: typeof options === 'function' ? options() : options,
    suggestions: typeof suggestions === 'function' ? suggestions() : suggestions
  }
}

const themePageSize = 20

export function listSettings ({ key, query, appearance, offset = 0 }) {
  if (key !== 'theme' && (query !== undefined || appearance !== undefined || offset !== 0)) {
    throw new Error('Search and pagination are available for the theme setting')
  }
  const catalog = editableSettings()
  if (key === undefined) return Object.keys(catalog).filter(isSettingAvailable)
  const { save, ...details } = lookup(catalog, key)
  if (key !== 'theme') return { key, ...details }
  if (query !== undefined && typeof query !== 'string') throw new Error('Expected a theme search string')
  if (appearance !== undefined && !['dark', 'light'].includes(appearance)) throw new Error('Expected dark or light appearance')
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Expected a non-negative integer offset')

  const search = (query || '').trim().toLowerCase()
  const matches = details.options.filter(option =>
    (!appearance || option.appearance === appearance) &&
    (!search || option.label.toLowerCase().includes(search) || option.value.toLowerCase().includes(search))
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

export function validateSetting ({ key, value }) {
  const field = lookup(editableSettings(), key)
  const { type, min, max, maxLength, options } = field
  const isArray = type.startsWith('array')
  const valueType = typeof value
  const correctType = isArray
    ? Array.isArray(value) && (type !== strings.type || value.every(v => typeof v === 'string'))
    : valueType === type
  if (!correctType) throw new Error(`Expected ${type} for ${key}`)
  if (type === 'number' && (!Number.isFinite(value) || value < min || value > max)) {
    throw new Error(`Number outside the allowed range for ${key}`)
  }
  if (maxLength && value.length > maxLength) throw new Error(`Maximum length for ${key} is ${maxLength}`)
  if (field.credentialFreeUrl && /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#@]*:[^/?#@]+@/i.test(value.trim())) {
    throw new Error('Use an address without a password')
  }
  if (options) {
    const allowed = new Set(options.map(o => o.value ?? o))
    if (!(isArray ? value : [value]).every(v => allowed.has(v))) {
      throw new Error(`Invalid option for ${key}. Call list_settings with this key for available values.`)
    }
  }
  return field
}

export async function updateSetting ({ key, value }) {
  // Options may have changed while the user was reviewing the request.
  const field = validateSetting({ key, value })
  if (field.save) await field.save(value)
  else window.store.setConfig({ [key]: value })
  return { updated: key, reloadRequired: field.reloadRequired, restartRequired: field.restartRequired }
}
