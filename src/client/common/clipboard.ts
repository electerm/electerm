/**
 * clipboard related
 */

import message from '../components/common/message'

interface CopySelectionEvent {
  currentTarget: Pick<globalThis.HTMLInputElement, 'value' | 'selectionStart' | 'selectionEnd'>
  preventDefault(): void
}

const fileRegWin = /^(remote:)?\w:\\.+/
const fileReg = /^(remote:)?\/.+/

export const readClipboard = () => {
  return window.pre.readClipboard()
}

export const readClipboardAsync = () => {
  const {
    readClipboardSync,
    readClipboard
  } = window.pre
  return readClipboardSync ? readClipboardSync() : Promise.resolve(readClipboard())
}

export const copy = (str: string) => {
  message.success({
    content: window.translate('copied'),
    key: 'copy-message'
  })
  window.pre.writeClipboard(str)
}

// Only a full selection requests the invitation. Copying just the visible
// address or port must never add a password to the clipboard.
export function copyFullSelection (event: CopySelectionEvent, copyLink: () => void) {
  const { value, selectionStart, selectionEnd } = event.currentTarget
  if (!value || selectionStart !== 0 || selectionEnd !== value.length) return
  event.preventDefault()
  copyLink()
}

export const cut = (str: string, itemTitle = '') => {
  message.success('Cutted ' + itemTitle, 2)
  window.pre.writeClipboard(str)
}

export const hasFileInClipboardText = (
  text = readClipboard()
) => {
  if (text === null) return false
  // Known file entries retain their boundaries even if a name contains a
  // newline or the server reported a relative working directory.
  if (window.store?.copiedRemoteFiles?.text === text) return true
  const arr = text.split('\n')
  return arr.reduce((prev, t) => {
    return prev &&
      (fileReg.test(t) || fileRegWin.test(t))
  }, true)
}
