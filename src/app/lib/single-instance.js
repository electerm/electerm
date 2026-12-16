/**
 * Single instance lock with socket-based IPC fallback
 * for Electron versions where additionalData doesn't work (e.g., Electron 22)
 */

const net = require('net')
const fs = require('fs')
const path = require('path')
const { app } = require('electron')
const globalState = require('./glob-state')

// Get socket path based on platform. Resolved on use, not at require time:
// create-app.js sets the app name after this module is loaded, and the name is
// part of the path.
function getSocketPath () {
  const appName = app.getName()
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\${appName}-instance-lock`
  }
  // Never a shared /tmp: any local account could pre-create the socket there
  // and read the CLI secrets (--password/--passphrase/--private-key-path) that
  // a second launch sends before the single-instance lock is taken. The sticky
  // bit on /tmp also stops cleanupSocket() from removing someone else's file.
  // XDG_RUNTIME_DIR and userData are both per-user; the run/ subdirectory is
  // created 0700 so no other account can reach the socket at all.
  const base = process.env.XDG_RUNTIME_DIR || app.getPath('userData')
  return path.join(base, 'run', `${appName}-instance.sock`)
}

// Clean up stale socket file on Unix
function cleanupSocket () {
  if (process.platform !== 'win32' && fs.existsSync(getSocketPath())) {
    try {
      fs.unlinkSync(getSocketPath())
    } catch (e) {
      // Ignore errors
    }
  }
}

/**
 * Start socket server to receive data from second instances
 * @param {Function} onSecondInstance - Callback when second instance sends data
 */
function startSocketServer (onSecondInstance) {
  const socketPath = getSocketPath()
  if (process.platform !== 'win32') {
    fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 })
  }
  cleanupSocket()

  const server = net.createServer((socket) => {
    let data = ''
    socket.on('data', (chunk) => {
      data += chunk.toString()
    })
    socket.on('end', () => {
      if (!data) return // A launch probe sends no command line.
      try {
        const parsed = JSON.parse(data)
        onSecondInstance(parsed)
      } catch (e) {
        console.error('Failed to parse second instance data:', e)
      }
    })
  })

  server.on('error', (err) => {
    console.error('Socket server error:', err)
  })

  server.listen(socketPath, () => {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(socketPath, 0o600)
      } catch (e) {
        // The 0700 parent directory is what actually keeps other users out.
      }
    }
  })

  // Clean up on app quit
  app.on('will-quit', () => {
    server.close()
    cleanupSocket()
  })

  return server
}

/**
 * Send data to primary instance via socket
 * @param {Object} data - Data to send
 * @returns {Promise<boolean>} - True if sent successfully
 */
function sendToFirstInstance (data) {
  return new Promise((resolve) => {
    const client = net.createConnection(getSocketPath(), () => {
      client.end(JSON.stringify(data))
    })

    client.on('error', () => {
      // No server listening, we are the first instance
      resolve(false)
    })

    client.on('close', () => {
      resolve(true)
    })
  })
}

/**
 * Handle second instance connection with socket fallback
 * @param {Object} progs - Parsed command line options
 * @returns {Promise<boolean>} - True if this is the primary instance
 */
async function handleSingleInstance (progs) {
  // Try to send to existing instance first via socket
  const sent = await sendToFirstInstance(progs?.options?.mcp ? undefined : progs)
  // Claim the native lock before binding the socket. Two fresh launches
  // racing to start must not remove each other's socket.
  if (sent || !app.requestSingleInstanceLock()) return false

  // We are the primary instance, start socket server
  startSocketServer((data) => {
    // Older launchers can still send the full payload instead of an empty probe.
    if (data?.options?.mcp) return
    const win = globalState.get('win')
    if (win) {
      if (win.isMinimized()) {
        win.restore()
      }
      win.focus()
      win.webContents.send('add-tab-from-command-line', data)
    }
  })

  return true
}

module.exports = {
  handleSingleInstance,
  sendToFirstInstance,
  startSocketServer
}
