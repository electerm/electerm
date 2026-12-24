/**
 * Clipboard sync between this machine and a VNC server. noVNC only offers
 * `clipboardPasteFrom` and the `clipboard` event, when to use them is up to us.
 */

// Keys that start a paste: Ctrl/Cmd+V, Ctrl+Shift+V, Shift+Insert. Reacting to
// the modifier gives the server time to take the text before the V arrives, and
// does not depend on the keyboard layout.
const pasteKeys = new Set(['Control', 'Meta', 'Insert'])
const capture = { capture: true }

export class VncClipboardSync {
  constructor ({ read, write, getRfb }) {
    this.read = read
    this.write = write
    this.getRfb = getRfb
  }

  // last text both sides are known to have
  last = null

  // Remote -> local
  receive = (text) => {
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

  handleKeyDown = (event) => {
    if (!event.repeat && pasteKeys.has(event.key)) {
      this.send()
    }
  }

  // noVNC calls stopPropagation() on canvas mouse and key events in the bubble
  // phase, so React's delegated handlers (or any bubble-phase listener) never
  // fire. CAPTURE-phase listeners on the wrapper run before noVNC, so the text
  // is also on the wire before the click or key itself.
  attach = (el) => {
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
