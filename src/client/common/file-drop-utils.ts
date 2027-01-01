/**
 * Common utilities for handling file drops
 */

import { getFolderFromFilePath } from '../components/sftp/file-read'
import { typeMap } from './constants/transfer.ts'

interface DroppedFile {
  type: keyof typeof typeMap
  path: string
  name: string
  base?: string
  ext?: string
  id?: string
  isDirectory?: boolean
  tabId?: string
  host?: string
}

// Earlier Electron releases exposed the path directly on the dropped File.
export const getFilePath = (file: globalThis.File & { path?: string }) => {
  if (file.path) {
    return file.path
  }
  // Try the official Electron 32+ method first if available
  if (window.api && window.api.getPathForFile) {
    return window.api.getPathForFile(file)
  }
  return file.name
}

export const getDropFileList = (dataTransfer: globalThis.DataTransfer): DroppedFile[] => {
  const fromFile = dataTransfer.getData('fromFile')
  if (fromFile) {
    // The file pane serializes the selection. Older versions sent a single row.
    const parsed: DroppedFile | DroppedFile[] = JSON.parse(fromFile)
    return Array.isArray(parsed)
      ? parsed
      : [parsed]
  }

  const { files } = dataTransfer
  const res: DroppedFile[] = []
  for (let i = 0, len = files.length; i < len; i++) {
    const item = files[i]
    if (!item) {
      continue
    }

    const filePath = getFilePath(item)
    if (filePath === null) continue
    const isRemote = false
    const fileObj = getFolderFromFilePath(filePath, isRemote)
    res.push({
      ...fileObj,
      type: typeMap.local
    })
  }
  return res
}

export const isUnsafeFilename = (filename: string) => {
  return /["'\n\r]/.test(filename)
}
