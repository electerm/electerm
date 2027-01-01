import type RFB from '@novnc/novnc'
import type { RemoteScreen } from '@novnc/novnc'

// noVNC handles resizing and tracks the primary screen. Read the full layout
// before it consumes the message, leaving its resize and reply handling intact.
export function watchDesktopSize (rfb: RFB) {
  const handleSize = rfb._handleExtendedDesktopSize
  rfb._handleExtendedDesktopSize = function () {
    const sock = this._sock
    if (sock.rQwait('ExtendedDesktopSize', 4)) return false
    const count = sock.rQpeek8()
    const length = 4 + count * 16
    if (sock.rQwait('ExtendedDesktopSize', length)) return false

    const bytes = sock.rQpeekBytes(length, false)
    const view = new DataView(bytes.buffer, bytes.byteOffset, length)
    const screens: RemoteScreen[] = []
    for (let offset = 4; offset < length; offset += 16) {
      screens.push({
        id: view.getUint32(offset),
        x: view.getUint16(offset + 4),
        y: view.getUint16(offset + 6),
        width: view.getUint16(offset + 8),
        height: view.getUint16(offset + 10),
        flags: view.getUint32(offset + 12)
      })
    }
    this.screens = screens
    this.dispatchEvent(new CustomEvent('screens', { detail: screens }))
    return handleSize.call(this)
  }
}
