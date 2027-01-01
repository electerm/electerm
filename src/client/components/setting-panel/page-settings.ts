import enUS from 'antd/es/locale/en_US'
import type { DataId } from '../../common/bookmark-types'
import { rendererTypes, terminalTypes } from '../../common/constants/terminal.ts'
import {
  backspaceModes, backgroundOptions, commonSettingToggles, cursorStyles, keywordColors,
  terminalSettingToggles, uiThemes
} from '../../common/setting-options.ts'
import isColorDark from '../../common/is-color-dark.ts'
import { leftSidebarIconOptions } from '../../common/left-sidebar-icon-defs.ts'
import { terminalDropOptions } from '../../common/terminal-drop-uploads.ts'
import { rightClickBehaviorList } from '../../common/right-click-behavior.ts'
import { terminalBellModes } from '../../common/tab-bell.ts'
import { unseenOutputModes } from '../../common/tab-attention.ts'

type Option = string | { value: DataId, label: string | number, appearance?: 'dark' | 'light' }
type Choices = readonly Option[] | (() => readonly Option[])

export interface SettingField {
  type: 'boolean' | 'string' | 'number' | 'integer' | 'array of strings' | 'array of objects' | 'bookmarks or workspace'
  min?: number
  max?: number
  maxLength?: number
  options?: Choices
  suggestions?: Choices
  colors?: readonly string[]
  description?: string
  restartRequired?: boolean
  reloadRequired?: boolean
}

interface ValidationMessages {
  types: Record<'string' | 'boolean' | 'number' | 'integer' | 'array' | 'object' | 'regexp', string>
  enum: string
  number: { min: string, range: string }
  string: { max: string }
}

export const bool = { type: 'boolean' } as const
export const string = { type: 'string' } as const
export const strings = { type: 'array of strings' } as const
const number = (min: number, max?: number) => ({ type: 'number' as const, min, max })
export const select = <T extends Choices>(options: T) => ({ ...string, options })
export const namedOptions = <T extends DataId>(items: readonly { id: T, name: string }[]) =>
  items.map(({ id, name }) => ({ value: id, label: name }))

// Ant Design's generic locale type allows partial overrides. The bundled
// English locale supplies string templates for all validation rules we use.
export const defaultValidationMessages = enUS.Form!.defaultValidateMessages as ValidationMessages

export function validateKeywords (keywords: readonly unknown[], messages = defaultValidationMessages) {
  const colors: readonly unknown[] = keywordColors
  for (const [index, item] of keywords.entries()) {
    const label = `keywords[${index}]`
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some(k => k !== 'keyword' && k !== 'color')) {
      throw new Error(`${label} · ${window.translate('examples')}: {"keyword":"error","color":"red"}`)
    }
    if (!('keyword' in item) || typeof item.keyword !== 'string') {
      throw validationError(messages.types.string, { label: label + '.keyword', type: 'string' })
    }
    if (!('color' in item) || !colors.includes(item.color)) {
      throw validationError(messages.enum, { label: label + '.color', enum: keywordColors.join(', ') })
    }
    try {
      RegExp(item.keyword, 'gi')
    } catch {
      throw validationError(messages.types.regexp, { label: label + '.keyword', type: 'RegExp' })
    }
  }
}

function fields<K extends string, T extends SettingField> (keys: readonly K[], field: T) {
  return Object.fromEntries(keys.map(k => [k, field])) as Record<K, T>
}

export function pageSettings () {
  const { store, et, translate: e } = window
  const close = e('close')
  const turnOff = e('turnOff')
  const toggles = [
    ...commonSettingToggles, ...terminalSettingToggles, 'enableGlobalProxy', 'restoreSessionOnStart',
    'initDefaultTabOnStart', 'saveTerminalLogToFile', 'addTimeStampToTermLog',
    'terminalBackgroundCoverMode', 'remoteMonitorBarEnabled'
  ] as const
  const textFields = [
    'customCss', 'keyword2FA', 'execWindows', 'execLinux', 'execMac', 'startDirectoryLocal',
    'terminalDownloadDirectory', 'terminalWordSeparator', 'shiftEnterMode', 'terminalBackgroundTextColor'
  ] as const
  const font = { ...string, description: 'Comma-separated font families', suggestions: () => et.fonts || [] }
  return {
    ...fields(toggles, bool),
    ...fields(textFields, string),
    proxy: string,
    tabSwitchingOrder: select([
      { value: 'sequential', label: e('sequential') },
      { value: 'mru', label: e('mostRecentlyUsed') }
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
      options: leftSidebarIconOptions.map<Option>(o => ({ value: o.id, label: e(o.text) }))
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
      description: 'For terminal bells (BEL) and OSC 9 or OSC 777 messages, tabIcon marks hidden tabs until viewed. tabIconAndDesktop also sends a desktop notification when electerm loses focus. It includes the program message unless hideIP is on. off ignores both bells and messages.'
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
  } satisfies Record<string, SettingField>
}

export function resolveField<T extends SettingField> (definition: T) {
  const { options, suggestions, ...field } = definition
  return {
    ...field,
    options: typeof options === 'function' ? options() : options,
    suggestions: typeof suggestions === 'function' ? suggestions() : suggestions
  }
}

export function validationError (template: string, variables: Record<string, string | number | undefined>) {
  return new Error(template.replace(/\$\{(\w+)\}/g, (_, name: string) => String(variables[name])))
}

export function validateValue (key: string, value: unknown, field: SettingField, uiMessages?: ValidationMessages) {
  const messages = uiMessages || defaultValidationMessages
  if (key === 'onStartSessions' || field.type === 'bookmarks or workspace') {
    if (typeof value === 'string' || (Array.isArray(value) && value.every(id => typeof id === 'string'))) return
    throw new Error(`${key} · ${window.translate('examples')}: "workspace-id" / ["bookmark-id"]`)
  }
  const { type, min, max, maxLength, options } = field
  const isArray = type === strings.type || type === 'array of objects'
  const valueType = Number.isSafeInteger(value) && type === 'integer' ? 'integer' : typeof value
  const correctType = isArray
    ? Array.isArray(value) && (type !== strings.type || value.every(v => typeof v === 'string'))
    : valueType === type
  if (!correctType || (type === 'number' && !Number.isFinite(value))) {
    const displayType = isArray ? (type === strings.type ? 'string[]' : 'object[]') : type
    throw validationError(messages.types[isArray ? 'array' : type], { label: key, type: displayType })
  }
  if (key === 'keywords' && Array.isArray(value)) validateKeywords(value, messages)
  if (typeof value === 'number' && ((min !== undefined && value < min) || (max !== undefined && value > max))) {
    const template = max === undefined ? messages.number.min : messages.number.range
    throw validationError(template, { label: key, min, max })
  }
  if (maxLength && typeof value === 'string' && value.length > maxLength) {
    throw validationError(messages.string.max, { label: key, max: maxLength })
  }
  if (options) {
    const values = typeof options === 'function' ? options() : options
    const allowed = new Set<unknown>(values.map(o => typeof o === 'string' ? o : o.value))
    if (!(Array.isArray(value) ? value : [value]).every(v => allowed.has(v))) {
      // Only the interactive editor displays a preview of configured choices.
      if (!uiMessages) throw new Error(`Invalid option for ${key}`)
      const choices = [...allowed].slice(0, 8)
      if (choices.length < allowed.size) choices.push('…')
      throw validationError(messages.enum, { label: key, enum: choices.join(', ') })
    }
  }
}
