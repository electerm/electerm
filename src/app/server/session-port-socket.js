const { EventEmitter } = require('events')

// File RPCs and graphical protocols each have a separate, ordered connection.
// These streams are closed on endpoint loss: a new RFB/SPICE/RDP client must
// negotiate its protocol again rather than replaying part of a binary stream.
class SessionPortSocket extends EventEmitter {
  constructor (port, protocol, graphics, onOpen) {
    super()
    this.port = port
    this.protocol = protocol || ''
    this.graphics = graphics
    this.readyState = 0
    this.CLOSED = 3
    this.bufferedAmount = 0
    this.openTimer = setTimeout(() => this.close(1001, 'Channel open timed out'), 10000)
    this.openTimer.unref()
    port.on('close', () => this.finish(1006, 'Channel disconnected', false))
    port.on('message', ({ data: frame }) => {
      if (!frame || this.readyState === 3) return
      if (frame.type === 'close') {
        this.close(frame.code, frame.reason)
      } else if (frame.type === 'open' && this.readyState === 0) {
        clearTimeout(this.openTimer)
        this.readyState = 1
        port.postMessage({ type: 'open', protocol: this.protocol })
        try {
          onOpen(this)
        } catch (err) {
          this.close(1011, err.message)
        }
      } else if (frame.type === 'data' && this.readyState === 1) {
        const { data } = frame
        if (typeof data === 'string') this.emit('message', data)
        else if (data instanceof ArrayBuffer || data instanceof Uint8Array) this.emit('message', Buffer.from(data))
      } else if (frame.type === 'ack' && this.graphics && Number.isSafeInteger(frame.bytes) && frame.bytes > 0) {
        this.bufferedAmount = Math.max(0, this.bufferedAmount - frame.bytes)
        if (this.readPaused && this.bufferedAmount <= 1024 * 1024) {
          this.readPaused = false
          this.readStream.resume()
        }
      }
    })
    port.start()
  }

  // VNC and SPICE stream directly from a TCP socket. RDP has its own TLS
  // relay which reads bufferedAmount to pause and resume the remote desktop.
  setReadStream (stream) {
    this.readStream = stream
  }

  send (chunk) {
    if (this.readyState !== 1) return
    let data = chunk
    if (ArrayBuffer.isView(chunk)) {
      const { buffer, byteOffset, byteLength } = chunk
      data = byteLength === buffer.byteLength ? buffer : buffer.slice(byteOffset, byteOffset + byteLength)
    }
    this.port.postMessage({ type: 'data', data })
    if (this.graphics) {
      this.bufferedAmount += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength
      if (this.readStream && !this.readPaused && this.bufferedAmount > 4 * 1024 * 1024) {
        this.readStream.pause()
        this.readPaused = true
      }
    }
  }

  close (code = 1000, reason = '') {
    this.finish(code, reason, true)
  }

  finish (code, reason, notify) {
    if (this.readyState === 3) return
    this.readyState = 3
    clearTimeout(this.openTimer)
    if (notify) this.port.postMessage({ type: 'close', code, reason })
    this.port.close()
    this.readStream = null
    this.emit('close', code, reason)
  }
}

module.exports = { SessionPortSocket }
