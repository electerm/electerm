const fs = require('node:fs')
const path = require('node:path')
const { Xmodem } = require('xmodem2')
const generate = require('../common/uid')
const sanitizeFilename = require('../common/sanitize-filename')

const EOT = 0x04
const ACK = 0x06
const CAN = 0x18

const XMODEM_STATE = {
  IDLE: 'idle',
  RECEIVING: 'receiving',
  SENDING: 'sending',
  WAITING_SAVE_PATH: 'waiting_save_path',
  WAITING_FILES: 'waiting_files'
}

// The sender accepts one response per read, so duplicate ACKs cannot
// advance another block. A cancellation after that response still applies.
function feedResponse (modem, bytes) {
  const cancel = bytes.indexOf(CAN)
  const response = cancel < 0 ? bytes : bytes.subarray(0, cancel)
  if (response.length) modem.feed(response)
  if (!modem.active) {
    const ack = response.indexOf(ACK)
    return ack < 0 ? response.length : ack + 1
  }
  if (cancel < 0) return bytes.length
  modem.feed(bytes.subarray(cancel, cancel + 1))
  return cancel + 1
}

// Electerm owns files, terminal I/O and UI events. The library handles all
// wire-level state, including retransmissions and the final EOT handshake.
class XmodemSession {
  constructor (term, ws) {
    this.term = term
    this.ws = ws
    this.state = XMODEM_STATE.IDLE
    this.pending = Buffer.alloc(0)
  }

  sendToClient (msg) {
    this.ws?.s?.({ action: 'xmodem-event', ...msg })
  }

  startReceive () {
    this.waitForSelection(XMODEM_STATE.WAITING_SAVE_PATH, 'receive-start')
  }

  startSend () {
    this.waitForSelection(XMODEM_STATE.WAITING_FILES, 'send-start')
  }

  waitForSelection (state, event) {
    if (this.isActive()) return
    this.state = state
    this.timer = setTimeout(() => this.finish(new Error('File selection timed out')), 30000)
    this.sendToClient({ event })
  }

  handleData (data, onOutput) {
    if (!this.isActive()) return false
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data)
    if (onOutput) this.onOutput = onOutput
    if (this.modem) {
      this.feed(bytes)
      return true
    }
    // A handshake can arrive between the two messages from the renderer.
    if (this.pending.length + bytes.length > 4096) {
      this.finish(new Error('Too much data before file selection'))
    } else {
      this.pending = Buffer.concat([this.pending, bytes])
    }
    return true
  }

  feed (bytes) {
    const modem = this.modem
    // A device may append a diagnostic or prompt to ACK, EOT or CAN.
    // feed() returns no offset. For downloads, only the library knows
    // whether an EOT or CAN is a terminator or part of a binary block.
    let offset = 0
    if (this.state === XMODEM_STATE.SENDING && modem.active) {
      offset = feedResponse(modem, bytes)
    } else {
      for (let i = 0; modem.active && i < bytes.length; i++) {
        if (bytes[i] === EOT || bytes[i] === CAN || i === bytes.length - 1) {
          modem.feed(bytes.subarray(offset, i + 1))
          offset = i + 1
        }
      }
    }
    this.term.writeLog?.(bytes.subarray(0, offset))
    if (offset < bytes.length) {
      this.pending = Buffer.concat([this.pending, bytes.subarray(offset)])
    }
  }

  writeRaw (data, wait = false) {
    const raw = Buffer.from(data)
    if (this.term.writeRaw) return this.term.writeRaw(raw, { wait })
    this.term.write(raw)
  }

  setSendFiles (files) {
    if (this.state !== XMODEM_STATE.WAITING_FILES) return
    try {
      if (files?.length !== 1) throw new Error('XMODEM sends one file at a time')
      const file = files[0]
      // Opening a FIFO for reading must not stall the session before fstat.
      this.fd = fs.openSync(file.path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
      const stat = fs.fstatSync(this.fd)
      if (!stat.isFile()) throw new Error('Select a regular file')
      this.state = XMODEM_STATE.SENDING
      return this.transfer(file.path, stat.size, modem => modem.send({
        size: stat.size,
        read: (offset, length) => {
          const buf = Buffer.alloc(length)
          return buf.subarray(0, fs.readSync(this.fd, buf, 0, length, offset))
        }
      }))
    } catch (err) {
      this.finish(err)
    }
  }

  setSavePath (dir, name) {
    if (this.state !== XMODEM_STATE.WAITING_SAVE_PATH) return
    try {
      const safeName = sanitizeFilename(name || `xmodem_${Date.now()}.bin`)
      let file = path.join(dir, safeName)
      try {
        this.fd = fs.openSync(file, 'wx')
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
        file = path.join(dir, safeName + '.' + generate())
        this.fd = fs.openSync(file, 'wx')
      }
      this.downloadPath = file
      this.state = XMODEM_STATE.RECEIVING
      return this.transfer(file, null, modem => modem.receive(block => {
        // A block must reach the file before we acknowledge it.
        if (fs.writeSync(this.fd, block) !== block.length) throw new Error('Incomplete file write')
      }))
    } catch (err) {
      this.finish(err)
    }
  }

  async transfer (file, size, start) {
    clearTimeout(this.timer)
    const name = path.basename(file)
    const type = this.state === XMODEM_STATE.RECEIVING ? 'download' : 'upload'
    let lastUpdate = 0
    let transferred = 0
    const started = Date.now()
    const progress = () => {
      lastUpdate = Date.now()
      const elapsed = (lastUpdate - started) / 1000
      this.sendToClient({
        event: 'progress',
        type,
        path: file,
        name,
        size,
        transferred,
        percent: size ? Math.floor(transferred * 100 / size) : 0,
        speed: elapsed ? Math.round(transferred / elapsed) : 0
      })
    }
    let lastWrite
    let writeError
    const modem = new Xmodem({
      write: data => {
        if (writeError) return
        const written = this.writeRaw(data, true)
        lastWrite = written?.catch?.(err => {
          writeError ??= err
          modem.cancel()
        })
      },
      onProgress: bytes => {
        transferred = bytes
        if (Date.now() - lastUpdate >= 500) progress()
      }
    })
    this.modem = modem
    try {
      this.sendToClient({ event: 'file-start', name, size })
      const early = this.pending
      this.pending = Buffer.alloc(0)
      const done = start(modem)
      if (early.length) this.feed(early)
      await done
      // Serial writes complete in order. The library resolves as soon as
      // it queues the final ACK, before the port can report a write error.
      if (lastWrite && this.modem === modem) {
        // The protocol timer has stopped. Flow control can still stall a
        // serial write, so keep this wait cancellable and bounded too.
        await new Promise((resolve, reject) => {
          this.endWriteWait = resolve
          this.timer = setTimeout(() => reject(new Error('Serial write timed out')), 10000)
          lastWrite.then(resolve)
        })
      }
      if (this.modem !== modem) return
      if (writeError) throw writeError
      this.closeFile()
      size ??= transferred
      progress()
      this.sendToClient({ event: 'file-complete', name, path: file })
      this.finish()
    } catch (err) {
      if (this.modem === modem) this.finish(writeError || err)
    }
  }

  closeFile (discard = false) {
    if (this.fd === undefined) return
    const fd = this.fd
    this.fd = undefined
    const file = this.downloadPath
    this.downloadPath = null
    try {
      if (discard && file) {
        // Never remove a replacement if the user moved the file mid-transfer.
        const opened = fs.fstatSync(fd, { bigint: true })
        const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
        if (current?.ino === opened.ino && current.dev === opened.dev) fs.unlinkSync(file)
      }
    } finally {
      fs.closeSync(fd)
    }
  }

  finish (err) {
    clearTimeout(this.timer)
    this.endWriteWait?.()
    this.endWriteWait = null
    const onOutput = this.onOutput
    const output = this.modem && this.pending
    // Once a modem is running it owns the wire cancellation. A selection
    // failure or cancellation before start still needs to release the peer.
    if (!this.modem) {
      try { this.writeRaw([CAN, CAN]) } catch {}
    }
    this.modem = null
    this.pending = Buffer.alloc(0)
    this.onOutput = null
    this.state = XMODEM_STATE.IDLE
    try {
      this.closeFile(true)
    } catch (closeError) {
      err = err || closeError
    }
    if (err) this.sendToClient({ event: 'session-error', error: err.message })
    this.sendToClient({ event: 'session-end' })
    if (output?.length) {
      // A peer usually sends several CANs to make cancellation reliable.
      const start = err ? output.findIndex(b => b !== CAN) : 0
      if (start >= 0) onOutput?.(output.subarray(start))
    }
  }

  cancel (err) {
    if (!this.isActive()) return
    this.modem?.cancel()
    this.finish(err)
  }

  isActive () {
    return this.state !== XMODEM_STATE.IDLE
  }

  destroy (err) {
    this.cancel(err)
    this.term = null
    this.ws = null
  }
}

/**
 * XmodemManager manages XMODEM sessions for multiple terminals
 */
class XmodemManager {
  constructor () {
    this.sessions = new Map()
  }

  getSession (pid, term, ws) {
    if (!this.sessions.has(pid)) {
      this.sessions.set(pid, new XmodemSession(term, ws))
    }
    return this.sessions.get(pid)
  }

  /**
   * Handle data for a terminal
   * @returns {boolean} true if data was consumed
   */
  handleData (pid, data, onOutput) {
    return this.sessions.get(pid)?.handleData(data, onOutput) ?? false
  }

  /**
   * Handle client message
   */
  handleMessage (pid, msg, term, ws) {
    const session = this.getSession(pid, term, ws)

    switch (msg.event) {
      case 'set-save-path':
        session.setSavePath(msg.path, msg.name)
        break
      case 'send-files':
        session.setSendFiles(msg.files)
        break
      case 'cancel':
        session.cancel()
        break
      case 'start-receive':
        session.startReceive()
        break
      case 'start-send':
        session.startSend()
        break
    }
  }

  destroySession (pid, err) {
    const session = this.sessions.get(pid)
    if (session) {
      session.destroy(err)
      this.sessions.delete(pid)
    }
  }

  isActive (pid) {
    const session = this.sessions.get(pid)
    return session ? session.isActive() : false
  }
}

const xmodemManager = new XmodemManager()

module.exports = {
  XmodemSession,
  XmodemManager,
  xmodemManager,
  XMODEM_STATE
}
