const { instSftpKeys, transferKeys } = require('../common/constants')
const {
  sftp,
  transfer,
  onDestroySftp,
  onDestroyTransfer,
  terminals,
  cleanAllSessions
} = require('./remote-common')
const app = process.parentPort ? null : require('express')()
const log = require('../common/log')
const {
  createTerm,
  testTerm,
  manageTunnel,
  resize,
  runCmd,
  execCmd,
  toggleTerminalLog,
  toggleTerminalLogTimestamp,
  setTerminalLogPath,
  startTerminalLogFile
} = require('./session-api')
const { supportsLocalCwd, watchLocalCwd, replyStartupLocalCwd } = require('./local-cwd')
const { normalizeExitStatus } = require('../common/exit-status')
const wsDec = require('./ws-dec')
const { zmodemManager } = require('./zmodem')
const { trzszManager } = require('./trzsz')
const { xmodemManager } = require('./xmodem')
const { sessionWorkerParent } = require('./session-worker-parent')
const { waitForFileLaunches } = require('./open-remote-file')
const { TerminalPortSocket } = require('./terminal-port-socket')
const { SessionPortSocket } = require('./session-port-socket')
const { postPortFrame } = require('./session-port-frame')
const parent = sessionWorkerParent(process)

const {
  tokenElecterm,
  electermHost,
  electermSessionId,
  wsPort,
  type
} = process.env

let terminalAttached = false
function markConnected () {
  terminalAttached = true
}

let bindTerminalPort
let terminalSocket
let localPtyExit
// Interactive SSH tabs have independent shell/port lifetimes in one worker.
const sshShells = new Map()

function reserveShell (pid) {
  if (cleanupCalled || sshShells.has(pid)) throw new Error('SSH shell unavailable')
  const shell = { files: new Set() }
  sshShells.set(pid, shell)
  return shell
}

function forgetShell (pid) {
  const shell = sshShells.get(pid)
  if (!shell) return
  sshShells.delete(pid)
  clearTimeout(shell.timer)
  for (const file of shell.files) file.close()
  if (process.parentPort || process.connected) parent.send({ type: 'ssh-shell-closed', pid })
  if (!sshShells.size) cleanup()
}

function trackFileSocket (pid, socket) {
  const shell = sshShells.get(pid)
  if (!shell || shell.files.has(socket)) return
  shell.files.add(socket)
  socket.on('close', () => shell.files.delete(socket))
}

function releaseShell (pid) {
  const shell = sshShells.get(pid)
  if (!shell) return
  if (shell.socket) shell.socket.close()
  else {
    terminals(pid)?.kill()
    forgetShell(pid)
  }
}
const portRoutes = new Map()
const channels = new Set()
let idleTimer

function verify (req) {
  const { token: to } = req.query
  if (to !== tokenElecterm) {
    throw new Error('not valid request')
  }
}

// True when the buffered data ends mid-way through a multi-byte UTF-8
// sequence (CJK chars are 3 bytes). Slow SSH servers (embedded router CLIs)
// often deliver one char split across TCP segments; flushing such a buffer
// right away would push a partial char to the client. Only the tail of the
// last buffer is inspected (at most 4 bytes), so this is O(1).
function hasIncompleteTrailingUtf8 (bufs) {
  const last = bufs[bufs.length - 1]
  if (!last) {
    return false
  }
  const buf = Buffer.isBuffer(last) ? last : Buffer.from(last)
  const len = buf.length
  if (!len) {
    return false
  }
  // Count trailing continuation bytes (10xxxxxx), at most 3
  let cont = 0
  while (cont < 3 && cont < len && (buf[len - 1 - cont] & 0xc0) === 0x80) {
    cont++
  }
  const leadIdx = len - 1 - cont
  if (leadIdx < 0) {
    // Whole buffer is continuation bytes; the lead byte was in a chunk that
    // was already flushed, so holding can not reassemble anything.
    return false
  }
  const lead = buf[leadIdx]
  if (lead < 0xc0) {
    // ASCII last byte, or stray continuations after ASCII: nothing to wait for
    return false
  }
  // Expected continuation count for this lead byte:
  // 110xxxxx -> 1, 1110xxxx -> 2, 11110xxx -> 3
  const needed = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3
  return cont < needed
}

if (app) require('./app-wrap')(app)

function route (name, handler) {
  if (!app) {
    portRoutes.set(name, handler)
    return
  }
  app.ws('/' + name + '/:id', (ws, req) => {
    verify(req)
    handler(ws, req.params.id, req.query)
  })
}

if (type === 'rdp') {
  route('rdp', function (ws, pid, { width, height }) {
    markConnected()
    const term = terminals(pid)
    term.ws = ws
    log.debug('ws: connected to rdp session ->', term.pid, 'width=', width, 'height=', height)
    term.start(width, height).catch(err => ws.close(1011, err.message.slice(0, 100)))
    ws.on('error', (err) => {
      log.error('rdp ws error:', err)
    })
    ws.on('close', () => {
      log.debug('ws: rdp session ws closed ->', term.pid)
      cleanup()
    })
  })
} else if (type === 'vnc') {
  route('vnc', function (ws, pid, query) {
    markConnected()
    const term = terminals(pid)
    term.ws = ws
    term.start(query.width, query.height).catch(err => ws.close(1011, err.message.slice(0, 100)))
    log.debug('ws: connected to vnc session ->', pid)
    ws.on('error', (err) => {
      log.error(err)
    })
    ws.on('close', () => {
      cleanup()
    })
  })
} else if (type === 'spice') {
  route('spice', function (ws, pid, query) {
    markConnected()
    const term = terminals(pid)
    log.debug('ws: connected to spice session ->', pid)
    term.start(query, ws).catch(err => ws.close(1011, err.message.slice(0, 100)))
    ws.on('error', (err) => {
      log.error(err)
    })
  })
} else {
  function attachTerminal (ws, term) {
    const { pid } = term
    const shell = sshShells.get(pid)
    if (shell) {
      clearTimeout(shell.timer)
      shell.socket = ws
    }
    log.debug('attached to terminal ->', pid)

    const dataBuffer = []
    let bufferedBytes = 0
    let sendTimeout = null
    // Time of the last actual flush. Lets a chunk arriving after an idle gap
    // (keystroke echo, command result) skip the coalescing delay entirely,
    // so only chunks arriving inside an active burst (floods) pay the 10ms
    // wait. Mirrors the client-side coalescing fast path.
    let lastFlushTime = 0
    const flushIntervalMs = 10

    const sendOutput = chunk => ws.sendOutput ? ws.sendOutput(chunk) : ws.send(chunk)

    const flushBufferedData = () => {
      if (!dataBuffer.length) {
        sendTimeout = null
        return
      }
      lastFlushTime = Date.now()
      const combinedData = Buffer.concat(dataBuffer, bufferedBytes)
      dataBuffer.length = 0
      bufferedBytes = 0

      // Write to log (keep this)
      term.writeLog(combinedData)

      // Check for zmodem escape sequence before sending to client
      const zmodemConsumed = zmodemManager.handleData(pid, combinedData, term, ws)
      if (zmodemConsumed) {
        sendTimeout = null
        return
      }

      // Check for trzsz magic key before sending to client
      const trzszConsumed = trzszManager.handleData(pid, combinedData, term, ws)
      if (trzszConsumed) {
        sendTimeout = null
        return
      }

      // Detect XMODEM auto-trigger markers from serial device
      if (term.port) {
        detectXmodemMarker(combinedData.toString('utf8'))
      }

      // XMODEM has already seen the raw input before batching.
      sendOutput(combinedData)
      sendTimeout = null
    }

    // Create ws.s function for zmodem to send messages to client
    ws.s = (data) => {
      ws.send(JSON.stringify(data))
    }

    // Auto-trigger XMODEM when the serial device sends a marker message.
    // The serial-shell.js sends these markers when the user types tx/rx.
    function detectXmodemMarker (text) {
      const txMatch = text.match(/\[XMODEM:TX:(.+?)\]/)
      if (txMatch) {
        ws.s({
          action: 'xmodem-event',
          event: 'auto-trigger-receive',
          name: txMatch[1]
        })
        return
      }
      const rxMatch = text.match(/\[XMODEM:RX\]/)
      if (rxMatch) {
        ws.s({
          action: 'xmodem-event',
          event: 'auto-trigger-send'
        })
      }
    }

    // Detach listeners from a previous WS connection for the same term.
    // Reconnects create a new WS but reuse the same term instance; without
    // this each reconnect stacks another 'data' handler, duplicating output
    // and pinning closed sockets/buffers in memory.
    if (term._wsDataHandler && typeof term.off === 'function') {
      try {
        term.off('data', term._wsDataHandler)
      } catch (_) {}
    }
    if (term._wsCloseHandler && typeof term.off === 'function') {
      try {
        term.off('close', term._wsCloseHandler)
        term.off('exit', term._wsCloseHandler)
      } catch (_) {}
    }

    let cwdWatcher
    const onTermData = function (data) {
      cwdWatcher?.refresh()
      // Check if zmodem session is active and handle data
      if (zmodemManager.isActive(pid)) {
        // Let zmodem handle the data, but still log it
        term.writeLog(data)
        zmodemManager.handleData(pid, data, term, ws)
        return
      }

      // Check if trzsz session is active and handle data
      if (trzszManager.isActive(pid)) {
        // Let trzsz handle the data, but still log it
        term.writeLog(data)
        trzszManager.handleData(pid, data, term, ws)
        return
      }

      // Detect XMODEM auto-trigger markers from serial device
      if (term.port) {
        const text = Buffer.isBuffer(data) ? data.toString('utf8') : data
        detectXmodemMarker(text)
      }

      // Serial and telnet streams have already offered their raw bytes below.
      if (!term.port && xmodemManager.handleData(pid, data, onTermData)) {
        return
      }

      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)

      // Bypass batching for very large chunks to avoid parser desync.
      if (chunk.length > 16384) {
        if (sendTimeout) {
          clearTimeout(sendTimeout)
          sendTimeout = null
        }
        if (dataBuffer.length) {
          flushBufferedData()
        }
        term.writeLog(chunk)
        const zmodemConsumed = zmodemManager.handleData(pid, chunk, term, ws)
        if (zmodemConsumed) {
          return
        }
        const trzszConsumed = trzszManager.handleData(pid, chunk, term, ws)
        if (trzszConsumed) {
          return
        }
        sendOutput(chunk)
        return
      }

      // Buffer incoming data instead of sending immediately for normal text workload
      dataBuffer.push(chunk)
      bufferedBytes += chunk.length
      // A fast SSH peer can fill several batches within the 10 ms timer.
      // Flush at the next acknowledgement boundary so reads pause in time.
      if (ws.shouldDrain?.(bufferedBytes)) {
        clearTimeout(sendTimeout)
        flushBufferedData()
        return
      }

      // Idle fast path: if nothing has been flushed within the coalescing
      // window, this is the start of a new burst (or a lone interactive
      // echo) rather than a continuation of a flood - send it right away
      // instead of paying the fixed delay. Only chunks arriving while a
      // burst is already in flight (elapsed < flushIntervalMs) get batched.
      const elapsed = Date.now() - lastFlushTime
      if (elapsed >= flushIntervalMs) {
        // Never fast-flush a buffer that ends mid-way through a multi-byte
        // UTF-8 char: a slow peer (router CLI) may deliver one char split
        // across TCP segments, and the remaining bytes usually land within a
        // few ms. Hold one coalescing window so they get concatenated first
        // (the completing chunk then flushes immediately via this same fast
        // path). Bounded by the timeout, so it can not stick.
        if (hasIncompleteTrailingUtf8(dataBuffer)) {
          if (!sendTimeout) {
            sendTimeout = setTimeout(flushBufferedData, flushIntervalMs)
          }
          return
        }
        if (sendTimeout) {
          clearTimeout(sendTimeout)
          sendTimeout = null
        }
        flushBufferedData()
        return
      }

      // If no timeout is pending, schedule a batched send
      if (!sendTimeout) {
        sendTimeout = setTimeout(flushBufferedData, flushIntervalMs - elapsed)
      }
    }
    term._wsDataHandler = onTermData
    // Offer raw bytes to XMODEM before line-ending or view conversion. Any
    // prompt sharing the final packet returns through the same display path.
    const onPortData = (rawData, display) => {
      if (!xmodemManager.handleData(pid, rawData, display)) display(rawData)
    }
    term.on('data', onTermData, onPortData)

    // Serial UI output (hex view lines, a view redraw, the byte cursor) is
    // the received bytes drawn another way, not new output: it goes out in
    // order with the data but around the log and the zmodem/xmodem parsers.
    // See TerminalSerial.show().
    const onUiData = function (data) {
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
      if (sendTimeout) {
        clearTimeout(sendTimeout)
        sendTimeout = null
      }
      // whatever was received before this goes first
      if (dataBuffer.length) {
        flushBufferedData()
      }
      if (ws.readyState === 1) {
        ws.send(chunk)
      }
    }
    term._wsUiHandler = onUiData

    let onCloseCalled = false
    // How the pty / ssh channel ended. `null` until the backend reports it, and
    // it stays null when the connection dies without an exit status, which is
    // the renderer's cue that this was not a clean exit (#4629).
    let exitStatus = null
    function onTermExit (code, signal) {
      exitStatus = normalizeExitStatus(code, signal)
    }
    if (typeof term.on === 'function') {
      try {
        term.on('exit', onTermExit)
      } catch (_) {}
    }

    function onClose (reason) {
      if (onCloseCalled) return
      // ssh2 closes stdout and stderr separately. The idle side may close
      // first while the other still holds paused data. Its own close follows
      // the final read. Explicit port closure must still tear down at once.
      if (shell && ws.readyState === 1 &&
          term.outputStreams.some(stream => stream?.readableLength && !stream.destroyed)) return
      onCloseCalled = true
      cwdWatcher?.close()
      if (ws.readyState === 1) {
        clearTimeout(sendTimeout)
        try { flushBufferedData() } catch (_) {}
      }
      // Detach this connection's listeners so a reconnect does not stack
      // duplicates on the reused term instance.
      if (typeof term.off === 'function') {
        try {
          term.off('exit', onTermExit)
        } catch (_) {}
      }
      if (term._wsDataHandler && typeof term.off === 'function') {
        try {
          term.off('data', term._wsDataHandler)
        } catch (_) {}
      }
      if (term._wsDataHandler === onTermData) {
        term._wsDataHandler = null
      }
      if (term._wsUiHandler === onUiData) {
        term._wsUiHandler = null
      }
      if (typeof term.off === 'function') {
        try {
          term.off('close', onClose)
          term.off('exit', onClose)
        } catch (_) {}
      }
      if (term._wsCloseHandler === onClose) {
        term._wsCloseHandler = null
      }
      // Cancel any pending batched send
      if (sendTimeout) {
        clearTimeout(sendTimeout)
        sendTimeout = null
      }
      dataBuffer.length = 0
      // Clean up zmodem session
      zmodemManager.destroySession(pid)
      // Clean up trzsz session
      trzszManager.destroySession(pid)
      // Clean up xmodem session
      // SerialPort can announce a disconnect before rejecting a queued write.
      xmodemManager.destroySession(pid, reason instanceof Error ? reason : undefined)
      // Transfer teardown can send control frames. The exit status belongs
      // after all output and control frames and immediately before close.
      if (typeof ws.s === 'function' && ws.readyState === 1) {
        try {
          ws.s(Object.assign({ action: 'session-exit' },
            exitStatus || normalizeExitStatus(null, null)))
        } catch (_) {}
      }
      term.kill()
      log.debug('Closed terminal ' + pid)
      if (shell) {
        if (ws instanceof TerminalPortSocket && ws.readyState !== 3) {
          ws.once('close', () => forgetShell(pid))
          ws.end()
        } else {
          ws.close?.()
          forgetShell(pid)
        }
        return
      }
      if (ws !== terminalSocket) ws.close?.()
      cleanup(ws === terminalSocket && ws.readyState === 1)
    }

    term._wsCloseHandler = onClose
    // node-pty on unix emits 'close' *before* 'exit', so a local session that
    // also listened to 'close' would report "no exit status" for a clean
    // `exit` and fall back to guessing. The pty's own 'exit' is the
    // authoritative end for a local session - node-pty guarantees it, with a
    // destroy timeout, even when the socket never closes.
    if (term.isLocal) {
      term.on('exit', onClose)
    } else {
      term.on('close', onClose)
    }

    ws.on('input-boundary', () => {
      clearTimeout(sendTimeout)
      flushBufferedData()
    })

    ws.on('message', function (msg, interrupt) {
      try {
        // Check if message is a zmodem or trzsz control message (JSON)
        if (typeof msg === 'string') {
          try {
            const parsed = JSON.parse(msg)
            if (parsed.action === 'zmodem-event') {
              zmodemManager.handleMessage(pid, parsed, term, ws)
              return
            }
            if (parsed.action === 'trzsz-event') {
              trzszManager.handleMessage(pid, parsed, term, ws)
              return
            }
            if (parsed.action === 'xmodem-event') {
              xmodemManager.handleMessage(pid, parsed, term, ws)
              return
            }
            if (parsed.action === 'serial-event') {
              if (typeof term.serialEvent === 'function') {
                // Log pending bytes with the encoding they arrived under.
                if (parsed.cmd === 'encoding' && dataBuffer.length) {
                  clearTimeout(sendTimeout)
                  flushBufferedData()
                }
                term.serialEvent(parsed, ws)
                  .catch(err => log.error('serial-event', err))
              }
              return
            }
            if (parsed.action === 'get-local-cwd') {
              replyStartupLocalCwd(term, ws, parsed).catch(err => log.error(err))
              return
            }
            if (parsed.action === 'follow-local-cwd') {
              cwdWatcher?.close()
              cwdWatcher = null
              if (term.isLocal && supportsLocalCwd && parsed.enabled === true) {
                cwdWatcher = watchLocalCwd(term.term.pid, cwd => {
                  if (ws.readyState === 1) ws.s({ action: 'local-cwd', cwd })
                })
              }
              return
            }
            if (parsed.action === 'keepalive') {
              // Write \n to the PTY.  In canonical mode the TTY line discipline
              // only delivers data to read() when a newline completes the line,
              // so \x00 (NUL) sits in the buffer and never wakes bash up.
              // A newline wakes bash's read(), resets the TMOUT alarm, and bash
              // simply re-displays the prompt.  The client suppresses that echo.
              // This is a protocol-level byte sequence, not typed input, so it
              // bypasses any tx line-ending rewriting - the same reason XMODEM
              // data goes through writeRaw.
              const wake = '\n\r\x1b[K'
              if (typeof term.writeRaw === 'function') {
                term.writeRaw(wake)
              } else {
                term.write(wake)
              }
              return
            }
          } catch (e) {
            // Not JSON, treat as regular terminal input
          }
        }
        // Let an active zmodem session observe Ctrl-C (transfer abort);
        // the keystroke itself is still written through untouched.
        const skipBacklog = interrupt && msg === '\x03' && shell &&
          !zmodemManager.isActive(pid) && !trzszManager.isActive(pid) && !xmodemManager.isActive(pid)
        zmodemManager.handleUserInput(pid, msg)
        term.write(msg)
        if (skipBacklog) ws.readInterruptedOutput()
      } catch (ex) {
        log.error(ex)
      }
    })

    ws.on('error', (err) => {
      log.error(err)
    })

    ws.on('close', onClose)
  }

  if (process.parentPort) {
    bindTerminalPort = pid => {
      const term = terminals(pid)
      if (term.isLocal && process.platform === 'darwin') {
        // On macOS node-pty delivers the shell's exit from a native thread.
        // Keep the worker alive for that callback even after cleanup drops
        // the session from the registry (Electron 22 can otherwise abort).
        localPtyExit = new Promise(resolve => term.on('exit', resolve))
      }
      if (term.initOptions.enableSsh !== false) {
        const socket = new TerminalPortSocket(markConnected)
        if (sshShells.has(pid)) {
          socket.outputStreams = term.outputStreams
          socket.waitForRenderer()
        } else {
          // node-pty may destroy a paused socket shortly after process exit,
          // before the renderer has acknowledged the last batch. Only apply
          // backpressure to these streams during a high-volume handoff.
          socket.moveStreams = term.outputStreams
          terminalSocket = socket
        }
        attachTerminal(socket, term)
      }
      return pid
    }
  } else {
    route('terminals', (ws, pid) => {
      markConnected()
      const term = terminals(pid)
      if (!term) return ws.close(1008, 'Session unavailable')
      attachTerminal(ws, term)
    })
  }

  // A desktop FTP worker belongs to one tab. Keep its validated account
  // across port loss (including a source window closing during a move).
  // An explicit reload replaces it. Worker shutdown cleans it up on close.
  const desktopFtp = process.parentPort && type === 'ftp'
  let ftpId
  route('sftp', (ws, id) => {
    wsDec(ws)
    if (!desktopFtp) ws.on('close', () => onDestroySftp(id))
    ws.on('message', (message) => {
      const msg = JSON.parse(message)
      const { action } = msg

      if (action === 'ftp-resume' && desktopFtp) {
        const account = id === ftpId && sftp(id)?.account
        if (!account) return ws.close(1008, 'FTP session unavailable')
        ws.s({ id: msg.uid, data: account })
      } else if (action === 'sftp-new') {
        if (desktopFtp) {
          if (msg.id !== id || msg.type !== 'ftp') return ws.close(1008, 'Invalid FTP session')
          if (ftpId) onDestroySftp(ftpId)
          ftpId = id
        }
        const { terminalId, type } = msg
        trackFileSocket(terminalId, ws)
        const Cls = type === 'ftp' ? require('./session-ftp').Ftp : require('./session-sftp').Sftp
        sftp(msg.id, new Cls({
          uid: msg.id,
          terminalId,
          type
        }))
      } else if (action === 'sftp-func') {
        const { id, args, func, uid } = msg
        const inst = sftp(id)
        if (inst) {
          if (!instSftpKeys.includes(func) || typeof inst[func] !== 'function') {
            ws.s({
              id: uid,
              error: {
                message: 'invalid sftp function: ' + func,
                stack: ''
              }
            })
            return
          }
          inst[func](...args)
            .then(data => {
              ws.s({
                id: uid,
                data
              })
            })
            .catch(err => {
              ws.s({
                id: uid,
                error: {
                  message: err.message,
                  stack: err.stack
                }
              })
            })
        }
      } else if (action === 'sftp-destroy') {
        const { id } = msg
        ws.close()
        if (!desktopFtp) onDestroySftp(id)
      }
    })
    // end
  })

  // transfer function
  route('transfer', (ws, id, { sftpId }) => {
    wsDec(ws)

    ws.on('close', () => {
      onDestroyTransfer(id, sftpId)
    })

    ws.on('message', (message) => {
      const msg = JSON.parse(message)
      const { action } = msg

      if (action === 'transfer-new') {
        const { sftpId, id, isFtp } = msg
        const session = sftp(sftpId)
        if (!session?.transfers) return ws.close(1008, 'File session unavailable')
        trackFileSocket(session.initOptions?.terminalId, ws)
        const encode = session.initOptions?.encode || 'utf8'
        const opts = Object.assign({}, msg, {
          sftp: session.sftp,
          fileSession: isFtp || session.isSshFsFallback ? null : session,
          conn: session.client,
          ftpSession: isFtp ? session : null,
          sftpId,
          ws,
          encode
        })
        const { Transfer } = isFtp ? require('./ftp-transfer') : require('./transfer')
        transfer(id, sftpId, new Transfer(opts))
      } else if (action === 'transfer-func') {
        const { id, func, args, sftpId } = msg
        if (func === 'destroy') {
          return onDestroyTransfer(id, sftpId)
        }
        if (!transferKeys.includes(func)) {
          return
        }
        const tr = transfer(id, sftpId)
        if (!tr || typeof tr[func] !== 'function') {
          return
        }
        tr[func](...args)
      }
    })
    // end
  })
}

if (process.parentPort) {
  parent.on('message', (message, ports) => {
    if (message?.type === 'stop-session') return stopWorker()
    if (type === 'ftp' && message?.type === 'detach-ftp') {
      for (const channel of channels) channel.close()
      return
    }
    if (message?.type !== 'attach-session-port') return
    const port = ports?.[0]
    if (!port) return
    const { pid, route, id, query = {}, protocols = [] } = message
    // A finished terminal can still have final frames for a late attachment.
    const shell = sshShells.get(pid)
    const socket = shell?.socket || (pid === electermSessionId && terminalSocket)
    if (route === 'terminals' && id === pid && socket && socket.readyState !== 3) {
      socket.attach(port)
      return
    }
    // A shell can outlive its SSH session while waiting to deliver final frames.
    const term = terminals(pid)
    const disconnected = type === 'ssh' && route === 'sftp' && !term
    if (!disconnected && (pid === electermSessionId || shell) && !cleanupCalled) {
      const open = portRoutes.get(route)
      const graphics = route === 'rdp' || route === 'vnc' || route === 'spice'
      // A VNC or RDP client's close tears down its upstream and this worker.
      // Reconnect starts a new handshake in a fresh worker. SPICE opens
      // several independent channels for one desktop session.
      const available = route === 'spice' || channels.size === 0
      if (open && (!graphics || (id === pid && term && available))) {
        // FTP creates its connection on the file channel and has no terminal.
        const fileOnly = type === 'ftp' || term?.initOptions?.enableSsh === false
        clearTimeout(idleTimer)
        const channel = new SessionPortSocket(port, protocols?.[0], graphics, ws => {
          if (fileOnly) markConnected()
          open(ws, id, query)
        })
        channels.add(channel)
        trackFileSocket(pid, channel)
        channel.once('close', () => {
          channels.delete(channel)
          if (channels.size || cleanupCalled) return
          if (graphics) cleanup()
          else if (fileOnly) {
            // SFTP reload replaces its file channel in the same session.
            idleTimer = setTimeout(cleanup, 120000)
            idleTimer.unref()
          }
        })
        return
      }
    }
    const reason = disconnected ? 'SSH session disconnected' : 'Session channel unavailable'
    postPortFrame(port, { type: 'close', code: 1008, reason })
    port.close()
  })
}

async function openTerminal (options, ws, share) {
  if (type !== 'ssh' || options.enableSsh === false) {
    const pid = await createTerm(options, ws)
    return bindTerminalPort ? bindTerminalPort(pid) : pid
  }
  const pid = options.uid
  const source = share && terminals(share.sourcePid)
  if (share && (!source?.openSharedShell || !sshShells.has(share.sourcePid))) {
    throw new Error('Source SSH connection unavailable')
  }
  const shell = reserveShell(pid)
  try {
    if (share) {
      parent.send({ type: 'ssh-shell-added', pid, token: share.shareToken, documentId: share.documentId })
      await source.openSharedShell(options, ws)
    } else {
      await createTerm(options, ws)
    }
    if (sshShells.get(pid) !== shell) {
      terminals(pid)?.kill()
      throw new Error('SSH shell closed')
    }
    if (bindTerminalPort) bindTerminalPort(pid)
    else {
      shell.timer = setTimeout(() => releaseShell(pid), 120000)
      shell.timer.unref()
    }
    return pid
  } catch (err) {
    if (sshShells.get(pid) === shell) forgetShell(pid)
    throw err
  }
}

parent.on('message', async (message) => {
  if (message.type === 'release-ssh-shell') return releaseShell(message.pid)
  if (message.type === 'common') {
    const msg = message.data
    const { action, id, body } = msg

    let promise

    const ws = {
      s: (data) => {
        parent.send({
          type: 'common',
          data
        })
      },
      once: (callack, id) => {
        const func = (arg) => {
          if (id === arg.id) {
            callack(arg)
            parent.removeListener('message', func)
          }
        }
        parent.on('message', func)
        // a prompt can be taken back before it is answered; without this the
        // listener (and the session object it closes over) would stay forever
        return () => parent.removeListener('message', func)
      }
    }

    if (action === 'share-ssh-terminal') {
      promise = openTerminal(body.options, ws, body)
    } else if (action === 'create-terminal') {
      promise = openTerminal(body, ws).then(pid => {
        const acceptedPasswordPrompt = terminals(pid)?.acceptedPasswordPrompt
        return acceptedPasswordPrompt ? { pid, acceptedPasswordPrompt } : pid
      })
    } else if (action === 'test-terminal') {
      promise = testTerm(body, ws)
    } else if (action === 'manage-ssh-tunnel') {
      promise = manageTunnel(body)
    } else if (action === 'resize-terminal') {
      promise = resize(body)
    } else if (action === 'toggle-terminal-log') {
      promise = toggleTerminalLog(body)
    } else if (action === 'toggle-terminal-log-timestamp') {
      promise = toggleTerminalLogTimestamp(body)
    } else if (action === 'set-terminal-log-path') {
      promise = setTerminalLogPath(body)
    } else if (action === 'start-terminal-log-file') {
      promise = startTerminalLogFile(body)
    } else if (action === 'run-cmd') {
      promise = runCmd(body)
    } else if (action === 'exec-cmd') {
      promise = execCmd(body)
    }

    const result = await promise
      .then(r => {
        return {
          id,
          data: r
        }
      })
      .catch(err => {
        log.error('common message error', err)
        return {
          id,
          error: {
            message: err.message,
            stack: err.stack
          }
        }
      })

    // Send the result back to the parent process
    parent.send(result)
  }
})

let server
const runServer = function () {
  return new Promise((resolve, reject) => {
    server = app.listen(wsPort, electermHost, () => {
      log.info('session server', 'runs on', electermHost, wsPort)
      resolve()
    })
    // a listen failure used to become an uncaughtException, leaving the parent
    // process waiting on serverInited forever (the terminal tab just hung).
    // express-ws also re-emits the http server's errors on its WebSocketServer,
    // and an unhandled 'error' there throws before the 'error' listener on the
    // http server runs -- so both need one.
    server.on('error', reject)
    const wss = app.getWss && app.getWss()
    if (wss) {
      wss.on('error', reject)
    }
  })
}

async function main () {
  try {
    if (app) await runServer()
  } catch (err) {
    log.error('session server', 'failed to listen on', `${electermHost}:${wsPort}`, err.message)
    try {
      parent.send({
        serverInited: false,
        error: { message: err.message, code: err.code }
      })
    } catch (e) {}
    setTimeout(() => process.exit(1), 100)
    return
  }
  parent.send({ serverInited: true })
}

main()

let cleanupCalled = false
async function exitWorker () {
  await waitForFileLaunches()
  // A shell ignoring SIGHUP must not hold up application quit.
  if (localPtyExit) await Promise.race([localPtyExit, new Promise(resolve => setTimeout(resolve, 500))])
  process.exit(0)
}

function exitSoon () {
  setTimeout(exitWorker, 2000)
}

function cleanup (retainFinalFrames = false) {
  if (cleanupCalled) {
    if (terminalSocket?.readyState === 2) terminalSocket.close()
    return
  }
  cleanupCalled = true
  clearTimeout(idleTimer)
  clearTimeout(noConnectionTimer)
  try {
    for (const channel of channels) channel.close()
    cleanAllSessions()
  } finally {
    if (retainFinalFrames) {
      terminalSocket.once('close', exitSoon)
      terminalSocket.end()
    } else {
      terminalSocket?.close()
      exitSoon()
    }
  }
}

function stopWorker () {
  // Revoke native sockets immediately while the worker finishes cleaning up.
  if (server) {
    server.close()
    for (const client of app.getWss().clients) client.terminate()
  }
  cleanup()
  // A tab release or backend kill can deliver SIGTERM before the host's
  // stop-session broadcast. Both end ownership of the desktop worker.
  if (process.parentPort) exitWorker()
}

// A Node worker receives disconnect when its parent's IPC channel disappears.
// Electron main owns the utility workers and terminates them on backend exit.
parent.on('disconnect', () => {
  log.warn('session-server: parent IPC disconnected, terminating')
  stopWorker()
})

// Self-terminate if no terminal transport connects within 2 minutes of server start
// This handles the case where the frontend unmounts before the WebSocket is established
const noConnectionTimer = setTimeout(() => {
  if (!terminalAttached) {
    log.warn('session-server: no terminal connection within 2min timeout, terminating')
    cleanup()
  }
}, 120000)
if (noConnectionTimer.unref) noConnectionTimer.unref()

process.on('uncaughtException', (err) => {
  log.error('uncaughtException', err)
  cleanup()
})
process.on('unhandledRejection', (err) => {
  log.error('unhandledRejection', err)
  cleanup()
})

process.on('SIGTERM', stopWorker)
