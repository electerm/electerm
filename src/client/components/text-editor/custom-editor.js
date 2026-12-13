import { safeGetItem } from '../../common/safe-local-storage.js'

export const CUSTOM_EDITOR_COMMAND_LS_KEY = 'customEditorCommand'
export const CUSTOM_EDITOR_AUTO_OPEN_LS_KEY = 'customEditorAutoOpen'

export function getAutoOpenCustomEditorCommand () {
  if (window.et.isWebApp || safeGetItem(CUSTOM_EDITOR_AUTO_OPEN_LS_KEY) !== 'true') {
    return ''
  }
  return safeGetItem(CUSTOM_EDITOR_COMMAND_LS_KEY).trim()
}
