import { fileOperationsMap, typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath, fileSeparator } from '../../common/resolve.ts'
import generate from '../../common/uid.ts'
import { getFolderFromFilePath, getLocalFileInfo } from './file-read.ts'
import { dropRoute } from './drop-route.ts'
import { getDropTargetPath, getTargetName } from './drop-target-path.ts'
import type { DataId } from '../../common/bookmark-types'
import type { FileTransfer, Side } from '../../models/transfer'
import type { DraggedFile, DropTab } from './drop-route'
import type { DropTarget } from './drop-target-path'
import type { PaneFile } from '../../types/sftp-view'

type Source = Pick<FileTransfer, 'tabId' | 'title' | 'host' | 'tabType' | 'fileRoute' | 'localTabId'>

function destination (name: string, from: Side, type: Side, path: string) {
  return fileEntryPath({ type, path, name: getTargetName(name, from, type, path) })
}

export function pasteTransfers (
  input: string | readonly PaneFile[], typeTo: Side, path: string, source: Source, operation?: FileTransfer['operation']
) {
  // Preserve entry boundaries for files copied in this window.
  const items = typeof input === 'string' ? input.split('\n') : input
  return items.map(item => {
    const typeFrom = typeof item === 'string' ? (item.startsWith('remote:') ? typeMap.remote : typeMap.local) : item.type
    const fromPath = typeof item === 'string' ? item.replace(/^remote:/, '') : fileEntryPath(item)
    const { name } = getFolderFromFilePath(fromPath, typeFrom === typeMap.remote)
    return {
      typeFrom,
      typeTo,
      fromPath,
      toPath: destination(name, typeFrom, typeTo, path),
      id: generate(),
      ...source,
      operation: operation || fileOperationsMap.cp
    } satisfies FileTransfer
  })
}

export function fileTransfer (
  file: PaneFile, source: Source, localTabId: DataId, typeTo: Side, path: string, operation?: FileTransfer['operation']
) {
  return {
    ...source,
    typeFrom: file.type,
    typeTo,
    fromPath: fileEntryPath(file),
    toPath: destination(file.name, file.type, typeTo, path),
    fromFile: file,
    id: generate(),
    localTabId,
    operation
  } satisfies FileTransfer
}

export function planDrop<T extends DropTab> (
  files: readonly DraggedFile[], target: DropTarget & { type: Side }, fromFileManager: boolean,
  currentPath: string, tab: T, tabs?: readonly T[]
) {
  const { type } = target
  const route = dropRoute(files, type, tab, tabs)
  if (!route) return
  const path = getDropTargetPath(target, currentPath, fileSeparator(type) === '\\')
  if (!path) return
  if (route.remoteToRemote) return { remoteToRemote: true as const, path }

  let operation: FileTransfer['operation'] = ''
  if (fromFileManager) {
    if (type === typeMap.local) operation = fileOperationsMap.cp
  } else if (files[0].type === type) {
    // Never move a selected folder into itself, even in a multi-file drag.
    if (!target.isDirectory || files.some(file => file.id === target.id)) return
    operation = fileOperationsMap.mv
  }
  return { path, operation, tab: route.tab }
}

export async function filterLocalFiles (files: readonly PaneFile[]) {
  const result = []
  for (const file of files) {
    const info = await getLocalFileInfo(fileEntryPath(file)).catch(console.log)
    if (info) result.push(info)
  }
  return result
}
