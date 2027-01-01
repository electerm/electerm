import { fileEntryPath } from '../../common/resolve.ts'
import { errorText } from '../../common/error-text.ts'
import sanitizeFilename from '../../common/sanitize-filename.ts'
import type { SftpOperations } from '../../types/sftp'
import type { PaneFile } from '../../types/sftp-view'

interface PreparedCopy {
  local: string
  fresh: boolean
}

interface Edit {
  path: string
  local?: string | null
  saved?: string
  pending: Promise<PreparedCopy | void>
  opening?: Promise<void> | null
}

export type RemoteEditors = ReturnType<typeof createRemoteEditors>

type OnChange = (version: string) => void
const changes = new Map<string, OnChange>()
let listening = false

// The connection owns the edits. Sorting, scrolling or navigating can
// unmount the original file row and assign a new id to the same file.
export function createRemoteEditors (sftp: Pick<SftpOperations, 'readFile' | 'writeFile'>) {
  const edits = new Map<string, Edit>()
  let closed = false
  let moving = false

  function release (edit: Edit) {
    const { local } = edit
    if (!local) return
    edit.local = null
    changes.delete(local)
    window.pre.runGlobalAsync('closeRemoteEditorFile', local)
      .catch(window.store.onError)
  }

  async function save (edit: Edit, local: string, mode: PaneFile['mode'], version: string) {
    if (edit.local !== local) return
    if (!window.fs.readFile) throw new Error('File access unavailable')
    const text = await window.fs.readFile(local)
    if (edit.local !== local) return
    if (text !== edit.saved) {
      // A failed write may have truncated the remote file. The next save
      // must upload even if it undoes the change back to the original text.
      edit.saved = undefined
      await sftp.writeFile(edit.path, text, mode)
      edit.saved = text
    }
    await window.pre.runGlobalAsync('remoteEditorSaved', local, version)
  }

  function watch (edit: Edit, local: string, mode: PaneFile['mode']) {
    if (!listening) {
      window.pre.ipcOnEvent('remote-editor-change', (_, path, version) => changes.get(path)?.(version))
      listening = true
    }
    changes.set(local, version => {
      edit.pending = edit.pending
        .then(() => save(edit, local, mode, version))
        .catch((err: unknown) => window.store.onError(new Error(`${edit.path}: ${errorText(err)} (${local})`)))
    })
  }

  async function prepare (edit: Edit, file: PaneFile) {
    if (closed) return
    const { local } = edit
    const exists = local && await window.fs.access(local).then(() => true, () => false)
    if (closed) return
    if (exists && edit.saved === undefined) return { local, fresh: false }
    let remote
    try {
      remote = await sftp.readFile(edit.path)
    } catch (err) {
      // The built-in editor cannot recover a failed remote read either.
      if (!closed) window.store.onError(err)
      return
    }
    if (closed) return
    if (exists && edit.saved === remote) return { local, fresh: false }
    // Retire a stale copy. The main process preserves any unsynced edits.
    release(edit)
    edit.saved = remote
    edit.local = await window.pre.runGlobalAsync(
      'createRemoteEditorFile', sanitizeFilename(file.name), remote
    )
    if (closed) return release(edit)
    watch(edit, edit.local, file.mode)
    return { local: edit.local, fresh: true }
  }

  async function launch (edit: Edit, prepared: Promise<PreparedCopy | void>, command: string) {
    const copy = await prepared
    if (!copy || closed) return
    try {
      await window.pre.runGlobalAsync('openFileWithEditor', copy.local, command)
    } catch (err) {
      if (closed) return
      if (copy.fresh) release(edit)
      throw err
    }
  }

  function open (file: PaneFile, command: string) {
    if (closed) return
    if (moving) {
      window.store.onError(new Error('Wait for the tab to finish moving before opening an external editor.'))
      return
    }
    const path = fileEntryPath(file)
    const edit: Edit = edits.get(path) || { path, pending: Promise.resolve() }
    if (edit.opening) return edit.opening
    edits.set(path, edit)
    // Serialize refreshes with writes, but allow saves during editor startup.
    const prepared = edit.pending.then(() => prepare(edit, file))
    edit.pending = prepared.catch(() => {})
    edit.opening = launch(edit, prepared, command).finally(() => {
      edit.opening = null
      if (!edit.local) edits.delete(path)
    })
    return edit.opening
  }

  function close () {
    closed = true
    for (const edit of edits.values()) release(edit)
    edits.clear()
  }

  return {
    open,
    close,
    hasEdits: () => edits.size > 0,
    setMoving: (value: boolean) => { moving = value }
  }
}
