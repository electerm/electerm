import enUS from 'antd/es/locale/en_US'
import { rendererTypes, terminalTypes } from '../../common/constants'
import {
  backspaceModes, backgroundOptions, commonSettingToggles, cursorStyles, keywordColors,
  terminalSettingToggles, uiThemes
} from '../../common/setting-options'
import isColorDark from '../../common/is-color-dark'
import { leftSidebarIconOptions } from '../../common/left-sidebar-icon-defs'
import { terminalDropOptions } from '../../common/terminal-drop-uploads'
import { rightClickBehaviorList } from '../../common/right-click-behavior'
import { terminalBellModes } from '../../common/tab-bell'
import { unseenOutputModes } from '../../common/tab-attention'

export const bool = { type: 'boolean' }
export const string = { type: 'string' }
export const strings = { type: 'array of strings' }
const number = (min, max) => ({ type: 'number', min, max })
export const select = options => ({ ...string, options })
export const namedOptions = items => items.map(({ id, name }) => ({ value: id, label: name }))
export const defaultValidationMessages = enUS.Form.defaultValidateMessages

export function validateKeywords (keywords, messages = defaultValidationMessages) {
  for (const [index, item] of keywords.entries()) {
    const label = `keywords[${index}]`
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some(k => k !== 'keyword' && k !== 'color')) {
      throw new Error(`${label} · ${window.translate('examples')}: {"keyword":"error","color":"red"}`)
    }
    if (typeof item.keyword !== 'string') {
      throw validationError(messages.types.string, { label: label + '.keyword', type: 'string' })
    }
    if (!keywordColors.includes(item.color)) {
      throw validationError(messages.enum, { label: label + '.color', enum: keywordColors.join(', ') })
    }
    try {
      RegExp(item.keyword, 'gi')
    } catch {
      throw validationError(messages.types.regexp, { label: label + '.keyword', type: 'RegExp' })
    }
  }
}

export function pageSettings () {
  const { store, et, translate: e } = window
  const close = e('close')
  const turnOff = e('turnOff')
  const toggles = [
    ...commonSettingToggles, ...terminalSettingToggles, 'enableGlobalProxy', 'restoreSessionOnStart',
    'initDefaultTabOnStart', 'saveTerminalLogToFile', 'addTimeStampToTermLog',
    'terminalBackgroundCoverMode', 'remoteMonitorBarEnabled'
  ]
  const textFields = [
    'customCss', 'keyword2FA', 'execWindows', 'execLinux', 'execMac', 'startDirectoryLocal',
    'terminalDownloadDirectory', 'terminalWordSeparator', 'shiftEnterMode', 'terminalBackgroundTextColor'
  ]
  const font = { ...string, description: 'Comma-separated font families', suggestions: () => et.fonts || [] }
  return {
    ...Object.fromEntries(toggles.map(k => [k, bool])),
    ...Object.fromEntries(textFields.map(k => [k, string])),
    proxy: string,
    tabSwitchingOrder: select([
      { value: 'sequential', label: e('sequential') },
      { value: 'mru', label: window.getLang()?.mostRecentlyUsed ? e('mostRecentlyUsed') : 'Most recently used' }
    ]),
    tabDoubleClickAction: select([
      { value: 'duplicate', label: e('duplicate') },
      { value: 'close', label: close === turnOff ? e('closeCurrentTab') : close },
      { value: 'none', label: turnOff }
    ]),
    sftpFileSizeUnit: select([
      { value: 'si', label: 'MB (1000 × 1000 B)' },
      { value: 'iec', label: 'MiB (1024 × 1024 B)' },
      { value: 'bytes', label: 'B' }
    ]),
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
    terminalBell: {
      ...select([
        { value: terminalBellModes.off, label: e('turnOff') },
        { value: terminalBellModes.tabIcon, label: e('terminalBellTabIcon') },
        { value: terminalBellModes.tabIconAndDesktop, label: e('terminalBellTabIconAndDesktop') }
      ]),
      description: 'When a terminal rings the bell (BEL) in a tab you are not looking at, tabIcon shows a bell icon on the tab until you view it. tabIconAndDesktop also shows a desktop notification when electerm is not focused. off ignores the bell.'
    },
    backspaceMode: {
      ...select(backspaceModes),
      description: 'For Backspace, ^? sends DEL (127) and ^H sends BS (8). Shift+Backspace sends the other byte.'
    },
    unseenTabOutput: {
      ...select([
        { value: unseenOutputModes.off, label: e('turnOff') },
        { value: unseenOutputModes.temporary, label: e('unseenTabOutputTemporary') },
        { value: unseenOutputModes.untilViewed, label: e('unseenTabOutputUntilViewed') }
      ]),
      description: 'temporary shows the output icon for 4 seconds. untilViewed shows it only for output received in a hidden tab and keeps it until you view that tab. off hides the output icon.'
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

export function validationError (template, variables) {
  return new Error(template.replace(/\$\{(\w+)\}/g, (_, name) => variables[name]))
}

export function validateValue (key, value, field, uiMessages) {
  const messages = uiMessages || defaultValidationMessages
  if (key === 'onStartSessions') {
    if (typeof value === 'string' || (Array.isArray(value) && value.every(id => typeof id === 'string'))) return
    throw new Error(`${key} · ${window.translate('examples')}: "workspace-id" / ["bookmark-id"]`)
  }
  const { type, min, max, maxLength, options } = field
  const isArray = type.startsWith('array')
  const valueType = Number.isSafeInteger(value) && type === 'integer' ? 'integer' : typeof value
  const correctType = isArray
    ? Array.isArray(value) && (type !== strings.type || value.every(v => typeof v === 'string'))
    : valueType === type
  if (!correctType || (type === 'number' && !Number.isFinite(value))) {
    const displayType = { 'array of strings': 'string[]', 'array of objects': 'object[]' }[type] || type
    throw validationError(messages.types[isArray ? 'array' : type], { label: key, type: displayType })
  }
  if (key === 'keywords') validateKeywords(value, messages)
  if ((type === 'number' || type === 'integer') && (value < min || value > max)) {
    const template = max === undefined ? messages.number.min : messages.number.range
    throw validationError(template, { label: key, min, max })
  }
  if (maxLength && value.length > maxLength) {
    throw validationError(messages.string.max, { label: key, max: maxLength })
  }
  if (options) {
    const allowed = new Set(options.map(o => o.value ?? o))
    if (!(isArray ? value : [value]).every(v => allowed.has(v))) {
      // Only the interactive editor displays a preview of configured choices.
      if (!uiMessages) throw new Error(`Invalid option for ${key}`)
      const choices = [...allowed].slice(0, 8)
      if (choices.length < allowed.size) choices.push('…')
      throw validationError(messages.enum, { label: key, enum: choices.join(', ') })
    }
  }
}
