import { typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath, fileInputPath } from '../../common/resolve.js'
import wait from '../../common/wait.js'

export async function createEntry (type, path, client, file, refresh) {
  const target = fileInputPath(type, path, file.nameTemp)
  const create = file.isDirectory ? client.mkdir : client.touch
  const created = await create(target).then(() => true).catch(window.store.onError)
  if (created) {
    if (type === typeMap.remote) await wait(500)
    await refresh()
  }
}

export async function renameEntry (type, path, client, oldName, newName, refresh, refreshAfterRemoval) {
  const from = fileEntryPath({ type, path, name: oldName })
  const to = fileInputPath(type, path, newName)
  if (type === typeMap.local) {
    await client.rename(from, to).catch(window.store.onError)
    await refresh()
    return
  }
  try {
    await client.rename(from, to)
    await refreshAfterRemoval([{ path, name: oldName }])
  } catch (error) {
    window.store.onError(error)
    await refresh()
  }
}
