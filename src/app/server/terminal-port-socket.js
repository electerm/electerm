const { EventEmitter } = require('events')
const { postPortFrame, portData } = require('./session-port-frame')

// Keep the terminal and its transfer parsers attached to one stream while a
// renderer replaces its MessagePort. Only output during a detach is buffered.
const maxReplayBytes = 1024 * 1024
const maxReplayFrames = 1024
// Bound the work queued ahead of an interactive tab. A port accepts writes
// even while the renderer is several seconds behind parsing them.
const drainIntervalBytes = 64 * 1024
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
    this.suspended = false
    this.replay = []
    this.replayBytes = 0
    this.truncated = false
    this.expiry = null
    this.outputBytes = 0
    this.pendingDrains = 0
    this.pausedStreams = []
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
      } else if (frame.type === 'suspend' && this.opened) {
        // Everything before this marker belongs in the source's screen.
        // Buffer subsequent output for either a new port or a cancelled move.
        this.opened = false
        this.suspended = true
        this.pauseOutput()
        this.resetOutput()
        this.waitForRenderer()
        this.post({ type: 'suspended' })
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
        this.suspended = false
        this.resumeOutput()
        clearTimeout(this.expiry)
        this.expiry = null
        this.onOpen()
        if (this.readyState === 2) this.close()
      } else if (frame.type === 'input-boundary' && this.opened) {
        this.emit('input-boundary')
        if (this.port === port && this.opened) this.post({ type: 'input-boundary' })
      } else if (frame.type === 'drained' && this.opened && this.pendingDrains) {
        this.pendingDrains--
        this.resumeOutput()
      } else if (frame.type === 'data' && this.opened) {
        const { data } = frame
        if (typeof data === 'string') {
          this.emit('message', data, frame.interrupt === true)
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
    this.resetOutput()
    this.waitForRenderer()
  }

  shouldDrain (bufferedBytes) {
    // Keep the coalescing buffer smaller than the remaining replay space.
    if (this.suspended && this.moveStreams) return bufferedBytes >= drainIntervalBytes
    return this.opened && this.outputStreams && this.outputBytes + bufferedBytes >= drainIntervalBytes
  }

  // Desktop SSH merges stderr into the channel before it can be paused.
  // read(n) on a paused Node Readable emits 'data' synchronously. Take just
  // the bytes already queued when Ctrl+C was sent, through the usual logger
  // and transfer parsers. Do not resume or credit any outstanding drains.
  readInterruptedOutput () {
    const channel = this.outputStreams?.[0]
    if (!this.pausedStreams.includes(channel) || !channel.isPaused?.() ||
        channel.readableLength < 2 * drainIntervalBytes) return
    const chunks = []
    this.interruptedOutput = chunks
    try {
      let remaining = channel.readableLength
      while (remaining && this.opened && !channel.destroyed) {
        const chunk = channel.read(Math.min(remaining, drainIntervalBytes))
        if (!chunk?.length) break
        remaining -= chunk.length
      }
    } finally {
      this.interruptedOutput = null
      if (chunks.length) this.send(Buffer.concat(chunks), true)
    }
  }

  sendOutput (chunk) {
    if (this.interruptedOutput) {
      this.interruptedOutput.push(chunk)
      return
    }
    this.send(chunk)
    this.trackOutput(chunk.length)
  }

  // Only pause this shell's readable streams. Other shells may share its
  // SSH transport, and input (including Ctrl+C) must remain writable.
  trackOutput (bytes) {
    if (!this.opened || !this.outputStreams || this.pausedStreams.length) return
    this.outputBytes += bytes
    if (this.outputBytes < drainIntervalBytes) return
    // Count the end of a packet crossing the boundary toward the next batch.
    this.outputBytes -= drainIntervalBytes
    // Let the next batch travel while xterm parses the previous one.
    if (!this.post({ type: 'drain' })) return
    if (++this.pendingDrains < 2) return
    this.pauseOutput()
  }

  pauseOutput (streams = this.outputStreams) {
    if (this.pausedStreams.length) return
    for (const stream of streams || []) {
      if (!stream?.pause || !stream.resume || stream.destroyed || stream.isPaused?.()) continue
      stream.pause()
      this.pausedStreams.push(stream)
    }
  }

  resetOutput () {
    this.outputBytes = 0
    this.pendingDrains = 0
    // A deliberate handoff can replace or lose its port before reopening.
    // Hold backpressure across that gap so replay cannot overflow.
    if (!this.suspended) this.resumeOutput()
  }

  resumeOutput () {
    if (!this.pausedStreams.length) return
    const streams = this.pausedStreams
    this.pausedStreams = []
    for (const stream of streams) {
      if (!stream.destroyed) stream.resume()
    }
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
    this.resetOutput()
    if (port) {
      // Superseded renderers must not mistake the handoff for a detached
      // endpoint and try to take this session back.
      postPortFrame(port, { type: 'close' })
      port.close()
    }
  }

  send (chunk, interrupted = false) {
    if (this.readyState !== 1) return
    if (this.opened) {
      const frame = { type: 'data', data: portData(chunk) }
      if (interrupted) frame.interrupted = true
      if (this.post(frame)) return
    }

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
    // Let a short-lived PTY flush on exit. For sustained local, Telnet or
    // serial output, stop reading with room for data already in flight.
    if (this.suspended && this.moveStreams &&
        (this.replayBytes >= maxReplayBytes / 2 || this.replay.length >= maxReplayFrames / 2)) {
      this.pauseOutput(this.moveStreams)
    }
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
    this.suspended = false
    clearTimeout(this.expiry)
    this.expiry = null
    this.releasePort()
    this.replay = []
    this.replayBytes = 0
    this.emit('close')
  }
}

module.exports = { TerminalPortSocket }
