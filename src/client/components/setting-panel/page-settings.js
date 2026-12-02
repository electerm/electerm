import { rendererTypes, terminalTypes } from '../../common/constants'
import {
  backspaceModes, backgroundOptions, commonSettingToggles, cursorStyles, keywordColors,
  terminalSettingToggles, uiThemes
} from '../../common/setting-options'
import isColorDark from '../../common/is-color-dark'
import { leftSidebarIconOptions } from '../../common/left-sidebar-icon-defs'
import { terminalDropOptions } from '../../common/terminal-drop-uploads'
import { rightClickBehaviorList } from '../../common/right-click-behavior'

export const bool = { type: 'boolean' }
export const string = { type: 'string' }
export const strings = { type: 'array of strings' }
const number = (min, max) => ({ type: 'number', min, max })
export const select = options => ({ ...string, options })
export const namedOptions = items => items.map(({ id, name }) => ({ value: id, label: name }))

export function validateKeywords (keywords) {
  for (const item of keywords) {
    if (!item || typeof item.keyword !== 'string' || !keywordColors.includes(item.color) ||
        Object.keys(item).some(k => k !== 'keyword' && k !== 'color')) {
      throw new Error('Each keyword needs a regular expression and a listed color')
    }
    RegExp(item.keyword, 'gi')
  }
}

export function pageSettings () {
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
    proxy: string,
    onStartSessions: { type: 'bookmarks or workspace' },
    useSystemTitleBar: { ...bool, restartRequired: true },
    language: {
      ...select(() => namedOptions(et.langs || [])),
      description: 'Application interface language. Reload to apply.',
      reloadRequired: true
    },
    theme: {
      ...select(() => uiThemes(store).map(({ id, name, uiThemeConfig }) => ({
        value: id,
        label: name,
        appearance: isColorDark(uiThemeConfig.main) ? 'dark' : 'light'
      }))),
      description: 'Color theme. Appearance describes the application UI background.'
    },
    leftSideBarIcons: {
      ...strings,
      options: leftSidebarIconOptions.map(o => ({ value: o.id, label: e(o.text) }))
    },
    hotkey: {
      ...string,
      description: 'Global Electron accelerator such as Control+2. Empty string clears it.'
    },
    execWindowsArgs: strings,
    execLinuxArgs: strings,
    execMacArgs: strings,
    sshReadyTimeout: { ...number(100), description: 'SSH connection timeout in milliseconds' },
    keepaliveInterval: { ...number(0, 20000000), description: 'SSH keepalive interval in milliseconds' },
    opacity: number(0, 1),
    scrollback: { type: 'integer', min: 1000, max: 0xffffffff },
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
      colors: keywordColors
    },
    sessionLogPath: string
  }
}

export function resolveField (definition) {
  const { options, suggestions, ...field } = definition
  return {
    ...field,
    options: typeof options === 'function' ? options() : options,
    suggestions: typeof suggestions === 'function' ? suggestions() : suggestions
  }
}

export function validateValue (key, value, field) {
  if (key === 'onStartSessions') {
    if (typeof value === 'string' || (Array.isArray(value) && value.every(id => typeof id === 'string'))) return
    throw new Error('onStartSessions expects a workspace ID or an array of bookmark IDs')
  }
  const { type, min, max, maxLength, options } = field
  const isArray = type.startsWith('array')
  const valueType = Number.isSafeInteger(value) && type === 'integer' ? 'integer' : typeof value
  const correctType = isArray
    ? Array.isArray(value) && (type !== strings.type || value.every(v => typeof v === 'string'))
    : valueType === type
  if (!correctType) throw new Error(`Expected ${type} for ${key}`)
  if (key === 'keywords') validateKeywords(value)
  if ((type === 'number' || type === 'integer') && (!Number.isFinite(value) || value < min || value > max)) {
    throw new Error(`Number outside the allowed range for ${key}`)
  }
  if (maxLength && value.length > maxLength) throw new Error(`Maximum length for ${key} is ${maxLength}`)
  if (options) {
    const allowed = new Set(options.map(o => o.value ?? o))
    if (!(isArray ? value : [value]).every(v => allowed.has(v))) {
      throw new Error(`Invalid option for ${key}`)
    }
  }
}
