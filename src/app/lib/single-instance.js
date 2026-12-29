/**
 * Single instance lock with socket-based IPC fallback
 * for Electron versions where additionalData doesn't work (e.g., Electron 22)
 */

const net = require('net')
const fs = require('fs')
const path = require('path')
const { createHash } = require('crypto')
const { app } = require('electron')
const { appPath } = require('../common/app-props')
const globalState = require('./glob-state')
const { getWindowState } = require('./window-manager')

// Use the same root as the database adapters, including portable installs.
function dataDirectory () {
  return process.env.DATA_PATH || path.join(appPath, 'electerm')
}

function canonicalPath (dir) {
  try {
    return fs.realpathSync.native(dir)
  } catch {
    return path.resolve(dir)
  }
}

function getInstanceName (root) {
  const appData = app.getPath('appData')
  if (appData && root === canonicalPath(path.join(appData, 'electerm'))) return app.getName()
  const hash = createHash('sha256').update(root).digest('hex')
  return app.getName() + '-' + hash.slice(0, 12)
}

// Get socket path based on platform. Resolved on use, not at require time:
// create-app.js sets the app name after this module is loaded, and the name is
// part of the path.
function getSocketPath () {
  const profile = canonicalPath(dataDirectory())
  const instanceName = getInstanceName(profile)
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\${instanceName}-instance-lock`
  }
  // Both launches must choose a private directory before sending CLI data.
  // A stale XDG_RUNTIME_DIR should not prevent the app from starting.
  const userData = app.getPath('userData')
  for (const base of [process.env.XDG_RUNTIME_DIR, profile, userData]) {
    if (!base || !path.isAbsolute(base)) continue
    const dir = path.join(base, 'run')
    const socketPath = path.join(dir, instanceName + '-instance.sock')
    // Leave room for the terminator in sockaddr_un, including on macOS.
    if (Buffer.byteLength(socketPath) > 103) continue
    try {
      if (base === userData || base === profile) fs.mkdirSync(base, { recursive: true, mode: 0o700 })
      const parent = fs.statSync(base)
      if (parent.uid !== process.getuid() || (parent.mode & 0o022)) continue
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      // mkdir leaves existing permissions untouched. Never follow a run/ link.
      const st = fs.lstatSync(dir)
      if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o077)) continue
      fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK)
      return socketPath
    } catch {
      // Try the next per-user location.
    }
  }
  return null
}

function cleanupSocket (socketPath) {
  if (process.platform === 'win32') return
  try {
    fs.unlinkSync(socketPath)
  } catch {
    // No stale socket.
  }
}

/**
 * Start socket server to receive data from second instances
 * @param {Function} onSecondInstance - Callback when second instance sends data
 */
function startSocketServer (onSecondInstance) {
  const socketPath = getSocketPath()
  // Electron's native lock still works without the IPC fallback.
  if (!socketPath) return null
  cleanupSocket(socketPath)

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
    cleanupSocket(socketPath)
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
    const socketPath = getSocketPath()
    if (!socketPath) return resolve(false)
    const client = net.createConnection(socketPath, () => {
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
async function handleSingleInstance (progs, onSecondInstance = forwardSecondInstance) {
  fs.mkdirSync(dataDirectory(), { recursive: true, mode: 0o700 })
  const profile = canonicalPath(dataDirectory())
  const userData = app.getPath('userData')
  // Chromium localStorage is keyed by the backend origin. Different
  // profiles routinely reuse the same port. Reserve the legacy session
  // directory for the default profile and isolate custom/portable ones
  // before app.ready, leaving userData and the OS storage keys unchanged.
  const name = getInstanceName(profile)
  if (name !== app.getName()) {
    const session = path.join(userData, 'profiles', name)
    fs.mkdirSync(session, { recursive: true, mode: 0o700 })
    app.setPath('sessionData', session)
  }
  // Try to send to existing instance first via socket
  const data = progs?.options?.mcp ? undefined : progs
  if (await sendToFirstInstance(data)) return false
  // Electron keys its native lock by userData, which can be shared by
  // different DATA_PATHs. Scope just the synchronous lock acquisition to
  // the database directory, preserving the existing Chromium storage path.
  try {
    app.setPath('userData', profile)
    if (!app.requestSingleInstanceLock(data ? { progs: data } : {})) return false
  } finally {
    app.setPath('userData', userData)
  }

  // We are the primary instance, start socket server
  startSocketServer(onSecondInstance)
  return true
}

function forwardSecondInstance (data) {
  // Older launchers can still send the full payload instead of an empty probe.
  if (data?.options?.mcp) return
  const win = globalState.get('win')
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
  if (!data) return
  const state = getWindowState(win)
  if (state && !globalState.get('desktopDocuments')?.isAuthorized(state.readyDocument)) {
    state.pendingLaunches.push(data)
    return
  }
  win.webContents.send('add-tab-from-command-line', data)
}

module.exports = {
  forwardSecondInstance,
  handleSingleInstance,
  sendToFirstInstance,
  startSocketServer
}
