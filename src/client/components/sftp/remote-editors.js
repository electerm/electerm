import resolve from '../../common/resolve.js'
import sanitizeFilename from '../../common/sanitize-filename.js'

const changes = new Map()
let listening = false

// The connection owns the edits. Sorting, scrolling or navigating can
// unmount the original file row and assign a new id to the same file.
export function createRemoteEditors (sftp) {
  const edits = new Map()
  let closed = false

  function release (edit) {
    edits.delete(edit.path)
    if (!edit.local) return
    changes.delete(edit.local)
    window.pre.runGlobalAsync('closeRemoteEditorFile', edit.local)
      .catch(window.store.onError)
  }

  function watch (edit, mode) {
    if (!listening) {
      window.pre.ipcOnEvent('remote-editor-change', (_, path, version) => changes.get(path)?.(version))
      listening = true
    }
    // Serialize saves per file. A later save must win even on a slow link.
    let pending = Promise.resolve()
    changes.set(edit.local, version => {
      pending = pending.then(async () => {
        if (!changes.has(edit.local)) return
        const text = await window.fs.readFile(edit.local)
        if (!changes.has(edit.local)) return
        if (text !== edit.saved) {
          await sftp.writeFile(edit.path, text, mode)
          edit.saved = text
        }
        await window.pre.runGlobalAsync('remoteEditorSaved', edit.local, version)
      }).catch(err => {
        window.store.onError(new Error(`${edit.path}: ${err.message} (${edit.local})`))
      })
    })
  }

  async function launch (edit, file, command) {
    const fresh = !edit.local
    try {
      if (fresh) {
        edit.saved = await sftp.readFile(edit.path)
        if (closed) return
        edit.local = await window.pre.runGlobalAsync(
          'createRemoteEditorFile', sanitizeFilename(file.name), edit.saved
        )
        if (closed) return release(edit)
        watch(edit, file.mode)
      }
      await window.pre.runGlobalAsync('openFileWithEditor', edit.local, command)
    } catch (err) {
      if (closed) return
      if (fresh) release(edit)
      // The built-in editor cannot recover a failed remote read either.
      if (edit.saved === undefined) return window.store.onError(err)
      throw err
    }
  }

  function open (file, command) {
    if (closed) return
    const path = resolve(file.path, file.name)
    const edit = edits.get(path) || { path }
    if (edit.opening) return edit.opening
    edits.set(path, edit)
    edit.opening = launch(edit, file, command).finally(() => {
      edit.opening = null
    })
    return edit.opening
  }

  function close () {
    closed = true
    for (const edit of edits.values()) release(edit)
  }

  return { open, close }
}
