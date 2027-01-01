import { typeMap } from '../../common/constants/transfer.ts'
import generate from '../../common/uid.ts'
import sanitizeFilename from '../../common/sanitize-filename.ts'
import type { PaneFile } from '../../types/sftp-view'
import type { RemoteEditors } from './remote-editors'

export type EditorFile = PaneFile

// Manual edits of local files operate directly on the original. Only a
// generated remote copy can be watched and cleaned up as a temporary file.
export async function openEditorFile<T> (
  file: EditorFile, text: string, open: (path: string, temporaryText?: string) => T, invalidPath: () => void
) {
  const { pre, fs } = window
  if (file.type === typeMap.local) return open(pre.resolve(file.path, file.name))

  const safeName = sanitizeFilename(file.name)
  const path = pre.resolve(pre.tempDir, `electerm-temp-${generate()}-${safeName}`)
  if (!path.startsWith(pre.tempDir + pre.sep)) {
    invalidPath()
    return
  }
  if (!fs.writeFile) throw new Error('File access unavailable')
  await fs.writeFile(path, text)
  return open(path, file.type === typeMap.remote ? text : undefined)
}

export function openCustomEditor (file: EditorFile, command: string, remoteEditors?: Pick<RemoteEditors, 'open'> | null) {
  if (file.type === typeMap.local) {
    const path = window.pre.resolve(file.path, file.name)
    return window.pre.runGlobalAsync('openFileWithEditor', path, command)
  }
  if (!remoteEditors) throw new Error('Remote editor unavailable')
  return remoteEditors.open(file, command)
}
