import { fileOperationsMap, typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath, fileSeparator } from '../../common/resolve.ts'
import generate from '../../common/uid.ts'
import { getFolderFromFilePath, getLocalFileInfo } from './file-read.js'
import { dropRoute } from './drop-route.js'
import { getDropTargetPath, getTargetName } from './drop-target-path.js'

function destination (name, from, type, path) {
  return fileEntryPath({ type, path, name: getTargetName(name, from, type, path) })
}

export function pasteTransfers (text, typeTo, path, source, operation) {
  return text.split('\n').map(item => {
    const remote = item.startsWith('remote:')
    const fromPath = remote ? item.slice('remote:'.length) : item
    const { name } = getFolderFromFilePath(fromPath, remote)
    const typeFrom = remote ? typeMap.remote : typeMap.local
    return {
      typeFrom,
      typeTo,
      fromPath,
      toPath: destination(name, typeFrom, typeTo, path),
      id: generate(),
      ...source,
      operation: operation || fileOperationsMap.cp
    }
  })
}

export function fileTransfer (file, source, localTabId, typeTo, path, operation) {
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
  }
}

export function planDrop (files, target, fromFileManager, currentPath, tab, tabs) {
  const { type } = target
  const route = dropRoute(files, type, tab, tabs)
  if (!route) return
  const path = getDropTargetPath(target, currentPath, fileSeparator(type) === '\\')
  if (!path) return
  if (route.remoteToRemote) return { remoteToRemote: true, path }

  let operation = ''
  if (fromFileManager) {
    if (type === typeMap.local) operation = fileOperationsMap.cp
  } else if (files[0].type === type) {
    // Never move a selected folder into itself, even in a multi-file drag.
    if (!target.isDirectory || files.some(file => file.id === target.id)) return
    operation = fileOperationsMap.mv
  }
  return { path, operation, tab: route.tab }
}

export async function filterLocalFiles (files) {
  const result = []
  for (const file of files) {
    const info = await getLocalFileInfo(fileEntryPath(file)).catch(console.log)
    if (info) result.push(info)
  }
  return result
}
