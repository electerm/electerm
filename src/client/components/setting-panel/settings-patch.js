import equal from 'fast-deep-equal'
import defaultSettings from '../../common/default-setting'
import { getRightClickBehavior } from '../../common/right-click-behavior'
import { normalizeLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'
import { osResolve } from '../../common/resolve'
import uid from '../../common/uid'
import { defaultValidationMessages, resolveField, validateValue, validationError } from './page-settings'
import { notifyLanguageChange } from './save-language'
import { settingsText } from './settings-messages'
import message from '../common/message'
import { fromAccelerator, readNativeKeyLayout } from '../shortcuts/native-hotkey'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'

export function settingValue (config, key, field) {
  if (!field) return
  if (key === 'rightClickBehavior') return getRightClickBehavior(config)
  if (key === 'leftSideBarIcons') return normalizeLeftSideBarIcons(config[key])
  if (key === 'keywords') return config.keywords ?? []
  return config[key] ?? defaultSettings[key] ?? (field.type === 'boolean' ? false : '')
}

// Compare against the last applied document. An omitted key is untouched,
// including when settings change elsewhere while the user has a JSON draft.
export function parseSettingsPatch (text, baseline, fields, messages = defaultValidationMessages) {
  const next = JSON.parse(text)
  if (!next || typeof next !== 'object' || Array.isArray(next)) {
    throw validationError(messages.types.object, { label: 'JSON', type: 'object' })
  }
  const patch = {}
  for (const [key, value] of Object.entries(next)) {
    if (!Object.hasOwn(fields, key)) throw new Error(`Unknown setting: ${key}`)
    if (equal(value, baseline[key])) continue
    validateValue(key, value, resolveField(fields[key]), messages)
    patch[key] = value
  }
  return patch
}

async function checkLogDirectory (path) {
  try {
    const probe = osResolve(path, '.electerm-' + uid() + '.tmp')
    const fd = await window.fs.openCustom(probe, 'wx', 0o600)
    try {
      await window.fs.closeCustom(fd)
    } finally {
      await window.fs.unlink(probe)
    }
  } catch {
    throw new Error(settingsText('settingsLogFolderError'))
  }
}

async function registerHotkey (hotkey) {
  if (hotkey) {
    const layout = await readNativeKeyLayout()
    if (isShortcutTaken(fromAccelerator(hotkey, { layout }), layout, { bindingName: 'hotkey' })) {
      throw new Error(window.translate('shortcutAlreadyExists'))
    }
  }
  if (!await window.pre.runGlobalAsync('changeHotkey', hotkey)) throw new Error(window.translate('hotkeyNotOk'))
}

function commit (store, patch) {
  const e = window.translate
  store.setConfig(patch)
  if (patch.disableConnectionHistory) store.history = []
  if ('language' in patch) notifyLanguageChange()
  if ('useSystemTitleBar' in patch) message.info(e('useSystemTitleBarTip'), 5)
}

// A host check can outlive the editor that started it. Keep later accepted
// edits, including form edits to just one key of a pending JSON patch.
let revision = 0
const lastCommit = new Map()
let pendingHotkey

export function applySettingsPatch (store, patch, onCommit) {
  if (!Object.keys(patch).length) return
  const version = ++revision
  function finish () {
    const current = {}
    for (const [key, value] of Object.entries(patch)) {
      if ((lastCommit.get(key) || 0) > version) continue
      lastCommit.set(key, version)
      current[key] = value
    }
    if (Object.keys(current).length) {
      commit(store, current)
      onCommit?.(current)
    }
  }
  if (!('hotkey' in patch) || window.et.isWebApp) {
    return patch.sessionLogPath ? checkLogDirectory(patch.sessionLogPath).then(finish) : finish()
  }
  // Native registration is itself a write. Perform registrations in order.
  async function apply () {
    if (patch.sessionLogPath) await checkLogDirectory(patch.sessionLogPath)
    await registerHotkey(patch.hotkey)
    finish()
  }
  const request = pendingHotkey ? pendingHotkey.then(apply) : apply()
  const settled = request.catch(() => {})
  pendingHotkey = settled
  settled.then(() => {
    if (pendingHotkey === settled) pendingHotkey = undefined
  })
  return request
}
