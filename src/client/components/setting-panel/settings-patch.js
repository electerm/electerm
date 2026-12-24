import equal from 'fast-deep-equal'
import defaultSettings from '../../common/default-setting'
import { requestBellPermission } from '../../common/tab-bell'
import { getRightClickBehavior } from '../../common/right-click-behavior'
import { normalizeLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'
import { checkWritableDirectory } from '../../common/check-writable-directory'
import { defaultValidationMessages, resolveField, validateValue, validationError } from './page-settings'
import { notifyLanguageChange } from './save-language'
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
  let checkTheme
  for (const [key, value] of Object.entries(next)) {
    if (!Object.hasOwn(fields, key)) throw new Error(`Unknown setting: ${key}`)
    if (equal(value, baseline[key])) continue
    if (key === 'theme' && window.store.needsItermTheme(value)) {
      // Reserve the edit's place in the same queue as directory and hotkey
      // checks before waiting for the catalog to validate a pasted scheme.
      checkTheme = async () => {
        await window.store.fetchItermThemes()
        validateValue(key, value, resolveField(fields[key]), messages)
      }
    } else {
      validateValue(key, value, resolveField(fields[key]), messages)
    }
    patch[key] = value
  }
  return { patch, checkTheme }
}

async function checkLogDirectory (path) {
  try {
    await checkWritableDirectory(path)
  } catch {
    throw new Error(window.translate('settingsLogFolderError'))
  }
}

async function registerHotkey (hotkey, isCurrent) {
  if (hotkey) {
    const layout = await readNativeKeyLayout()
    if (!isCurrent()) return false
    if (isShortcutTaken(fromAccelerator(hotkey, { layout }), layout, { bindingName: 'hotkey' })) {
      throw new Error(window.translate('shortcutAlreadyExists'))
    }
  }
  if (!await window.pre.runGlobalAsync('changeHotkey', hotkey)) throw new Error(window.translate('hotkeyNotOk'))
  return true
}

// Reset or sync can supersede an edit while Electron is registering it. Bring
// the native binding back in sync before the next queued registration starts.
async function restoreSavedHotkey (store, active) {
  const saved = () => store._config.hotkey ?? defaultSettings.hotkey
  while (active !== saved()) {
    const target = saved()
    if (await registerHotkey(target, () => saved() === target)) active = target
  }
}

function afterCommit (store, patch) {
  const e = window.translate
  if (patch.disableConnectionHistory) store.history = []
  if ('language' in patch) notifyLanguageChange()
  if ('useSystemTitleBar' in patch) message.info(e('useSystemTitleBarTip'), 5)
}

let pendingHotkey

export function applySettingsPatch (store, patch, onCommit, checkTheme) {
  if (!Object.keys(patch).length) return
  if ('terminalBell' in patch) requestBellPermission(patch.terminalBell, window.Notification)
  const { commit, isCurrent } = store.prepareConfigPatch(patch)
  function finish () {
    const current = commit()
    if (Object.keys(current).length) {
      afterCommit(store, current)
      onCommit?.(current)
    }
  }
  const nativeHotkey = 'hotkey' in patch && !window.et.isWebApp
  async function apply () {
    if (checkTheme) await checkTheme()
    if (patch.sessionLogPath) await checkLogDirectory(patch.sessionLogPath)
    // Registration changes native state, so filter superseded writes here too.
    if (nativeHotkey && isCurrent('hotkey')) {
      const current = () => isCurrent('hotkey')
      try {
        const changed = await registerHotkey(patch.hotkey, current)
        if (changed && !current()) await restoreSavedHotkey(store, patch.hotkey)
      } catch (err) {
        if (current()) throw err
        store.onError(err)
      }
    }
    finish()
  }
  if (!nativeHotkey) return checkTheme || patch.sessionLogPath ? apply() : finish()
  // Native registration is itself a write. Perform registrations in order.
  const request = pendingHotkey ? pendingHotkey.then(apply) : apply()
  const settled = request.catch(() => {})
  pendingHotkey = settled
  settled.then(() => {
    if (pendingHotkey === settled) pendingHotkey = undefined
  })
  return request
}
