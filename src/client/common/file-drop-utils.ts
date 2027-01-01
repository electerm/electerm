/**
 * Common utilities for handling file drops
 */

import { getFolderFromFilePath } from '../components/sftp/file-read'
import { typeMap } from './constants/transfer.ts'

interface DroppedFile {
  type: keyof typeof typeMap
  path: string
  name: string
  id?: string | number
  isDirectory?: boolean
  tabId?: string | number
  host?: string
}

function isPaneFile (row: unknown): row is DroppedFile {
  if (!row || typeof row !== 'object') return false
  const { type, path, name, id, isDirectory, tabId, host } = row as Record<string, unknown>
  return (type === typeMap.local || type === typeMap.remote) &&
    typeof path === 'string' && typeof name === 'string' && name !== '' &&
    (id === undefined || typeof id === 'string' || typeof id === 'number') &&
    (tabId === undefined || typeof tabId === 'string' || typeof tabId === 'number') &&
    (isDirectory === undefined || typeof isDirectory === 'boolean') &&
    (host === undefined || typeof host === 'string')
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
    try {
      const parsed: unknown = JSON.parse(fromFile)
      const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
      // Pane drops can move files. Never move part of a malformed selection.
      return rows.every(isPaneFile) ? rows : []
    } catch {
      return []
    }
  }

  const { files } = dataTransfer
  const res: DroppedFile[] = []
  for (let i = 0, len = files.length; i < len; i++) {
    const item = files[i]
    if (!item) {
      continue
    }

    const filePath = getFilePath(item)
    if (!filePath) continue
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
