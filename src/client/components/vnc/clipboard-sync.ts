/**
 * Clipboard sync between this machine and a VNC server. noVNC only offers
 * `clipboardPasteFrom` and the `clipboard` event, when to use them is up to us.
 */

import type RFB from '@novnc/novnc'
import { isMacJs } from '../../common/platform.ts'

const capture = { capture: true }

// Wait for the paste key. Sending on a modifier alone can expose local text
// to the server when the user just wants to copy or switch windows.
function isPasteShortcut (event: globalThis.KeyboardEvent, isMac: boolean) {
  const { key, ctrlKey, metaKey, shiftKey } = event
  if (event.repeat || event.isComposing || event.altKey || event.getModifierState?.('AltGraph')) {
    return false
  }
  if (key === 'Insert') {
    return shiftKey && !ctrlKey && !metaKey
  }
  // TigerVNC can receive a different symbol (e.g. Cyrillic м) at KeyV.
  // The physical key alone doesn't indicate a paste.
  if (key !== 'v' && key !== 'V') {
    return false
  }
  return metaKey ? isMac && !ctrlKey && !shiftKey : ctrlKey
}

interface ClipboardOptions {
  read(): string | null
  write(text: string): void
  getRfb(): Pick<RFB, 'viewOnly' | 'clipboardPasteFrom'> | undefined
  isMac?: boolean
}

export class VncClipboardSync {
  declare readonly read: ClipboardOptions['read']
  declare readonly write: ClipboardOptions['write']
  declare readonly getRfb: ClipboardOptions['getRfb']
  declare readonly isMac: boolean
  declare el?: globalThis.HTMLElement | null

  constructor ({ read, write, getRfb, isMac = isMacJs }: ClipboardOptions) {
    this.read = read
    this.write = write
    this.getRfb = getRfb
    this.isMac = isMac
  }

  // last text both sides are known to have
  last: string | null = null

  // Remote -> local
  receive = (text?: string) => {
    if (!text || text === this.last) {
      return
    }
    // Track so our own sync won't echo this same text back to the server
    // (some servers re-broadcast what they receive).
    this.last = text
    this.write(text)
  }

  // Local -> remote, only when the local clipboard has changed. Runs right when
  // the user is about to interact with the remote desktop instead of polling.
  send = () => {
    const rfb = this.getRfb()
    if (!rfb || rfb.viewOnly) {
      return
    }
    try {
      const text = this.read()
      if (!text || text === this.last) {
        return
      }
      rfb.clipboardPasteFrom(text)
      this.last = text
    } catch (e) {
      // clipboardPasteFrom can throw if the socket is in a bad state; the text
      // did not arrive, so the next click or key tries again
    }
  }

  handleKeyDown = (event: globalThis.KeyboardEvent) => {
    if (isPasteShortcut(event, this.isMac)) {
      this.send()
    }
  }

  // noVNC calls stopPropagation() on canvas mouse and key events in the bubble
  // phase, so React's delegated handlers (or any bubble-phase listener) never
  // fire. Capture on the wrapper to start syncing before noVNC forwards the
  // click or paste key. Extended clipboard servers request the text separately.
  attach = (el: globalThis.HTMLElement | null) => {
    this.detach()
    // A new connection may be a new server session that has none of our text.
    this.last = null
    if (!el) {
      return
    }
    this.el = el
    el.addEventListener('mousedown', this.send, capture)
    el.addEventListener('keydown', this.handleKeyDown, capture)
  }

  detach = () => {
    this.el?.removeEventListener('mousedown', this.send, capture)
    this.el?.removeEventListener('keydown', this.handleKeyDown, capture)
    this.el = null
  }
}
