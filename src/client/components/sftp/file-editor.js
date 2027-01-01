import { typeMap } from '../../common/constants/transfer.ts'
import generate from '../../common/uid.js'
import sanitizeFilename from '../../common/sanitize-filename.ts'

// Manual edits of local files operate directly on the original. Only a
// generated remote copy can be watched and cleaned up as a temporary file.
export async function openEditorFile (file, text, open, invalidPath) {
  const { pre, fs } = window
  if (file.type === typeMap.local) return open(pre.resolve(file.path, file.name))

  const safeName = sanitizeFilename(file.name)
  const path = pre.resolve(pre.tempDir, `electerm-temp-${generate()}-${safeName}`)
  if (!path.startsWith(pre.tempDir + pre.sep)) {
    invalidPath()
    return
  }
  await fs.writeFile(path, text)
  return open(path, file.type === typeMap.remote ? text : undefined)
}

export function openCustomEditor (file, command, remoteEditors) {
  if (file.type === typeMap.local) {
    const path = window.pre.resolve(file.path, file.name)
    return window.pre.runGlobalAsync('openFileWithEditor', path, command)
  }
  return remoteEditors.open(file, command)
}
