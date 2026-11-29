const { EventEmitter } = require('events')

// Keep the terminal and its transfer parsers attached to one stream while a
// renderer replaces its MessagePort. Only output during a detach is buffered.
const maxReplayBytes = 1024 * 1024
const maxReplayFrames = 1024
const detachGraceMs = 120000
const truncationNotice = new TextEncoder().encode(
  '\x18\r\n[Electerm: earlier output was lost while the terminal was detached]\r\n'
).buffer

class TerminalPortSocket extends EventEmitter {
  constructor (onOpen, graceMs = detachGraceMs) {
    super()
    this.onOpen = onOpen
    this.graceMs = graceMs
    this.readyState = 1
    this.port = null
    this.opened = false
    this.replay = []
    this.replayBytes = 0
    this.truncated = false
    this.expiry = null
  }

  attach (port) {
    if (this.readyState === 3) {
      port.close()
      return
    }
    // An old port can deliver close or queued input after its replacement
    // arrives. Only the current port is allowed to control the shell.
    this.releasePort()
    this.port = port
    this.waitForRenderer()
    port.on('close', () => {
      if (this.port !== port) return
      this.port = null
      this.opened = false
      this.waitForRenderer()
    })
    port.on('message', ({ data: frame }) => {
      if (this.port !== port || !frame) return
      if (frame.type === 'close') {
        this.close()
      } else if (frame.type === 'open' && !this.opened) {
        // The renderer has installed its listeners. Queue the acknowledgement
        // ahead of every terminal byte, including output produced before open.
        port.postMessage({ type: 'open' })
        this.opened = true
        clearTimeout(this.expiry)
        this.expiry = null
        this.onOpen()
        if (this.truncated) port.postMessage({ type: 'data', data: truncationNotice })
        for (const data of this.replay) port.postMessage({ type: 'data', data })
        this.replay = []
        this.replayBytes = 0
        this.truncated = false
        if (this.readyState === 2) this.close()
      } else if (frame.type === 'data' && this.opened) {
        const { data } = frame
        if (typeof data === 'string') {
          this.emit('message', data)
        } else if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
          this.emit('message', Buffer.from(data))
        }
      }
    })
    port.start()
  }

  waitForRenderer () {
    if (!this.expiry) {
      this.expiry = setTimeout(() => this.close(), this.graceMs)
      this.expiry.unref()
    }
  }

  releasePort () {
    const port = this.port
    this.port = null
    this.opened = false
    if (port) {
      // Superseded renderers must not mistake the handoff for a detached
      // endpoint and try to take this session back.
      port.postMessage({ type: 'close' })
      port.close()
    }
  }

  send (chunk) {
    if (this.readyState !== 1) return
    const size = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    if (!this.opened && size > maxReplayBytes) {
      this.replay = []
      this.replayBytes = 0
      this.truncated = true
      return
    }
    // A pooled Buffer may share a slab with unrelated data. Pass only the
    // bytes belonging to this frame across the process boundary.
    let data = chunk
    if (ArrayBuffer.isView(chunk)) {
      const { buffer, byteOffset, byteLength } = chunk
      data = this.opened && byteLength === buffer.byteLength
        ? buffer
        : buffer.slice(byteOffset, byteOffset + byteLength)
    }
    if (this.opened) {
      this.port.postMessage({ type: 'data', data })
      return
    }
    while (this.replay.length >= maxReplayFrames || this.replayBytes + size > maxReplayBytes) {
      const oldest = this.replay.shift()
      this.replayBytes -= typeof oldest === 'string' ? Buffer.byteLength(oldest) : oldest.byteLength
      this.truncated = true
    }
    this.replay.push(data)
    this.replayBytes += size
  }

  // The shell has exited. Give an absent renderer the rest of its grace
  // period to collect the queued output and exit status.
  end () {
    if (this.readyState !== 1) return
    if (this.opened) return this.close()
    this.readyState = 2
    this.waitForRenderer()
  }

  close () {
    if (this.readyState === 3) return
    this.readyState = 3
    clearTimeout(this.expiry)
    this.expiry = null
    this.releasePort()
    this.replay = []
    this.replayBytes = 0
    this.emit('close')
  }
}

module.exports = { TerminalPortSocket }
