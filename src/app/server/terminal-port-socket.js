const { EventEmitter } = require('events')
const { postPortFrame, portData } = require('./session-port-frame')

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
    port.on('close', () => this.detached(port))
    port.on('message', ({ data: frame }) => {
      if (this.port !== port || !frame) return
      if (frame.type === 'close') {
        this.close()
      } else if (frame.type === 'open' && !this.opened) {
        // The renderer has installed its listeners. Queue the acknowledgement
        // ahead of every terminal byte, including output produced before open.
        if (!this.post({ type: 'open' })) return
        if (this.truncated && this.replay[0]?.data !== truncationNotice) {
          if (!this.post({ type: 'data', data: truncationNotice })) return
        }
        this.truncated = false
        // Consume each frame only after posting succeeds. Another port can
        // pick up at the failed frame without replaying the delivered prefix.
        while (this.replay.length) {
          const { data, size } = this.replay[0]
          if (!this.post({ type: 'data', data })) return
          this.replay.shift()
          this.replayBytes -= size
        }
        this.opened = true
        clearTimeout(this.expiry)
        this.expiry = null
        this.onOpen()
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

  detached (port) {
    if (this.port !== port) return
    this.port = null
    this.opened = false
    this.waitForRenderer()
  }

  post (frame) {
    const port = this.port
    if (postPortFrame(port, frame)) return true
    this.detached(port)
    port.close()
    return false
  }

  releasePort () {
    const port = this.port
    this.port = null
    this.opened = false
    if (port) {
      // Superseded renderers must not mistake the handoff for a detached
      // endpoint and try to take this session back.
      postPortFrame(port, { type: 'close' })
      port.close()
    }
  }

  send (chunk) {
    if (this.readyState !== 1) return
    if (this.opened && this.post({ type: 'data', data: portData(chunk) })) return

    let size = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    let data
    if (size > maxReplayBytes) {
      // Drop an oversized frame intact: partial control messages or terminal
      // sequences cannot be replayed safely. Mark the gap at its position
      // and retain the surrounding frames under the usual byte/frame limits.
      if (this.replay[this.replay.length - 1]?.data === truncationNotice) return
      data = truncationNotice
      size = 0
    } else {
      data = portData(chunk, true)
    }
    while (this.replay.length >= maxReplayFrames || this.replayBytes + size > maxReplayBytes) {
      this.replayBytes -= this.replay.shift().size
      this.truncated = true
    }
    this.replay.push({ data, size })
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
