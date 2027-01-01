import { typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath, fileInputPath } from '../../common/resolve.ts'
import wait from '../../common/wait.ts'
import type { Side } from '../../models/transfer'
import type { FileOperations } from '../../types/filesystem'
import type { SftpOperations } from '../../types/sftp'

type Client = Partial<FileOperations> | SftpOperations
type Refresh = () => unknown

export async function createEntry (
  type: Side, path: string, client: Pick<Client, 'mkdir' | 'touch'>,
  file: { nameTemp: string, isDirectory: boolean }, refresh: Refresh
) {
  const target = fileInputPath(type, path, file.nameTemp)
  const create = file.isDirectory ? client.mkdir : client.touch
  if (!create) throw new Error('File access unavailable')
  const created = await create(target).then(() => true).catch(window.store.onError)
  if (created) {
    if (type === typeMap.remote) await wait(500)
    await refresh()
  }
}

export async function renameEntry (
  type: Side, path: string, client: Pick<Client, 'rename'>, oldName: string, newName: string,
  refresh: Refresh, refreshAfterRemoval?: (removed: { path: string, name: string }[]) => unknown
) {
  const from = fileEntryPath({ type, path, name: oldName })
  const to = fileInputPath(type, path, newName)
  if (!client.rename) throw new Error('File access unavailable')
  if (type === typeMap.local) {
    await client.rename(from, to).catch(window.store.onError)
    await refresh()
    return
  }
  try {
    await client.rename(from, to)
    if (refreshAfterRemoval) await refreshAfterRemoval([{ path, name: oldName }])
    else await refresh()
  } catch (error) {
    window.store.onError(error)
    await refresh()
  }
}
