/**
 * open the text editor, load/mount it on demand
 */

import { refs, refsStatic } from '../common/ref'

let pending = null

// Save is bound to the file row in the original tab, including while
// the editor chunk is loading for the first time.
export function hasTabEditor (tabId) {
  if (!window.store.textEditorRequested) return false
  const id = pending?.id || refsStatic.get('text-editor')?.state.id
  return !!id && refs.get(id)?.props.tab.id === tabId
}

/**
 * request to open the text editor with file data,
 * if the editor is not mounted yet, mount it first
 * and keep the data as pending, editor will consume
 * it on mount
 * @param {object} data { id, file }
 */
export function openTextEditor (data) {
  const editor = refsStatic.get('text-editor')
  if (editor) {
    editor.openEditor(data)
    return
  }
  pending = data
  window.store.textEditorRequested = true
}

export function takePendingTextEditorData () {
  const data = pending
  pending = null
  return data
}
