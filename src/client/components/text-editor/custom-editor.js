import { useSyncExternalStore } from 'react'
import { safeGetItem, safeSetItem } from '../../common/safe-local-storage.js'

export const CUSTOM_EDITOR_COMMAND_LS_KEY = 'customEditorCommand'
export const CUSTOM_EDITOR_AUTO_OPEN_LS_KEY = 'customEditorAutoOpen'
const changed = 'custom-editor-changed'

function subscribe (notify) {
  window.addEventListener(changed, notify)
  window.addEventListener('storage', notify)
  return () => {
    window.removeEventListener(changed, notify)
    window.removeEventListener('storage', notify)
  }
}

function readCommand () {
  return safeGetItem(CUSTOM_EDITOR_COMMAND_LS_KEY)
}

function readAutoOpen () {
  return safeGetItem(CUSTOM_EDITOR_AUTO_OPEN_LS_KEY) === 'true'
}

function save (key, value) {
  safeSetItem(key, String(value))
  window.dispatchEvent(new Event(changed))
}

export function useCustomEditorCommand () {
  return [useSyncExternalStore(subscribe, readCommand), value => save(CUSTOM_EDITOR_COMMAND_LS_KEY, value)]
}

export function useCustomEditorAutoOpen () {
  return [useSyncExternalStore(subscribe, readAutoOpen), value => save(CUSTOM_EDITOR_AUTO_OPEN_LS_KEY, value)]
}

export function getAutoOpenCustomEditorCommand () {
  return !window.et.isWebApp && readAutoOpen() ? readCommand().trim() : ''
}

// Only generated copies have temporaryText. A local file belongs to the user.
export async function openWatchedEditor (path, command, temporaryText) {
  try {
    const watching = window.pre.runGlobalAsync('watchFile', path)
    if (window.pre.isWin) await watching
    await window.pre.runGlobalAsync('openFileWithEditor', path, command)
  } catch (err) {
    if (!window.pre.isWin) throw err
    await window.pre.runGlobalAsync('unwatchFile', path).catch(console.error)
    if (temporaryText !== undefined) {
      // A native editor can save changes before exiting with an error.
      try {
        if (await window.fs.readFile(path) === temporaryText) {
          await window.fs.unlink(path)
        }
      } catch (cleanupError) {
        console.error(cleanupError)
      }
    }
    throw err
  }
}
