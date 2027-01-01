import { getItem, setItem } from './safe-local-storage.ts'
import { openDialog } from '../services/dialogs.ts'
import type { OpenDialogOptions } from '../types/platform'

export const lastSaveFolderKey = 'last-save-folder'

/**
 * Open a folder select dialog, remembers last selected folder in
 * localStorage and uses it as next dialog's defaultPath.
 * Pass `defaultPath` to override the remembered one.
 */
export async function chooseSaveDirectory (opts: OpenDialogOptions = {}): Promise<string | undefined> {
  const {
    defaultPath,
    ...rest
  } = opts
  const title = window.translate('chooseFolder')
  const savePaths = await openDialog({
    title,
    message: title,
    defaultPath: defaultPath || getItem(lastSaveFolderKey) || undefined,
    properties: [
      'openDirectory',
      'showHiddenFiles',
      'createDirectory',
      'noResolveAliases',
      'treatPackageAsDirectory',
      'dontAddToRecent'
    ],
    ...rest
  })
  if (!Array.isArray(savePaths) || !savePaths.length) {
    return undefined
  }
  if (savePaths[0]) {
    setItem(lastSaveFolderKey, savePaths[0])
  }
  return savePaths[0]
}
