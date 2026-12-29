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
const { sendLaunch, takeStartupLaunches } = require('./window-manager')

// A sessionData change requires a restart. Keep secondary requests and OS
// events out of files and command lines. The relaunch helper inherits this
// value only while it starts, and the next process consumes it before
// opening windows or starting the backend.
const handoffKey = 'ELECTERM_PENDING_LAUNCHES'

function relaunchWithPending (profile, launches) {
  const events = takeStartupLaunches()
  if (!launches.length && !events.length) return app.relaunch()
  try {
    process.env[handoffKey] = JSON.stringify({ profile, launches, events })
    app.relaunch()
  } finally {
    delete process.env[handoffKey]
  }
}

function takePending (profile, launches) {
  const raw = process.env[handoffKey]
  if (!raw) return
  delete process.env[handoffKey]
  let saved
  try {
    saved = JSON.parse(raw)
  } catch {
    return
  }
  if (saved?.profile !== profile || !Array.isArray(saved.launches) || !Array.isArray(saved.events)) return
  launches.push(...saved.launches)
  for (const event of saved.events) {
    if (event?.channel === 'open-tab' || event?.channel === 'add-tab-from-command-line') {
      sendLaunch(event.channel, event.data)
    }
  }
}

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

function profileId (root) {
  return createHash('sha256').update(root).digest('hex').slice(0, 12)
}

// Older releases used a single Chromium directory even for portable and
// DATA_PATH installations. Its plaintext local favorites have no profile
// identifier. Assign it to at most one profile, without copying its data.
function selectSession (profile, userData) {
  const appData = app.getPath('appData')
  const isDefault = appData && profile === canonicalPath(path.join(appData, 'electerm'))
  const id = isDefault ? 'default' : profileId(profile)
  const marker = path.join(userData, 'session-owner')
  const isolated = path.join(userData, 'profiles', id)
  const legacy = fs.existsSync(path.join(userData, 'Local Storage'))
  const existing = fs.existsSync(path.join(profile, 'users'))
  function claim () {
    try {
      fs.writeFileSync(marker, id, { flag: 'wx', mode: 0o600 })
      return true
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      return fs.readFileSync(marker, 'utf8') === id
    }
  }

  if (fs.existsSync(marker)) {
    if (fs.readFileSync(marker, 'utf8') === id) return
  } else if (id === 'default' && (!legacy || existing) && !fs.existsSync(isolated)) {
    fs.mkdirSync(userData, { recursive: true, mode: 0o700 })
    if (claim()) return
  }

  fs.mkdirSync(isolated, { recursive: true, mode: 0o700 })
  app.setPath('sessionData', isolated)
  // A secondary or MCP launch also creates this directory. Its existence
  // says nothing about whether the user chose to keep storage separate.
  const decision = path.join(isolated, 'keep-separate')
  if (id === 'default' || fs.existsSync(marker) || fs.existsSync(decision) ||
    fs.existsSync(path.join(userData, 'users'))) return
  const keepSeparate = () => fs.writeFileSync(decision, '', { mode: 0o600 })
  // A new profile has no old storage to recover. Record that before
  // creating its users directory makes it look like an existing install.
  if (!existing || !legacy) return keepSeparate()
  return { claim, keepSeparate }
}

// Get socket path based on platform. Resolved on use, not at require time:
// create-app.js sets the app name after this module is loaded, and the name is
// part of the path.
function getSocketPath () {
  const profile = canonicalPath(dataDirectory())
  // Different appData roots can share a runtime directory or pipe namespace.
  const instanceName = app.getName() + '-' + profileId(profile)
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
async function handleSingleInstance (progs, onSecondInstance = forwardSecondInstance, launches = []) {
  fs.mkdirSync(dataDirectory(), { recursive: true, mode: 0o700 })
  const profile = canonicalPath(dataDirectory())
  takePending(profile, launches)
  const userData = app.getPath('userData')
  // sessionData must be chosen before ready, independently of the port.
  const migration = selectSession(profile, userData)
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

  if (migration && !progs?.options?.mcp) {
    await app.whenReady()
    const { response } = await require('electron').dialog.showMessageBox({
      type: 'question',
      message: 'Does your previous Electerm browser storage belong to this profile?',
      detail: profile + '\n\nOnly use the previous storage if its local SFTP favorites, workspace and browsing data belong to this profile. Electerm will restart to use it.',
      buttons: ['Keep separate', 'Use previous storage'],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 0) migration.keepSeparate()
    if (response === 1 && migration.claim()) {
      relaunchWithPending(profile, launches)
      return false
    }
  }
  // We are the primary instance, start socket server
  startSocketServer(onSecondInstance)
  return true
}

function forwardSecondInstance (data) {
  // Older launchers can still send the full payload instead of an empty probe.
  if (data?.options?.mcp) return
  sendLaunch('add-tab-from-command-line', data)
}

module.exports = {
  forwardSecondInstance,
  handleSingleInstance,
  sendToFirstInstance,
  startSocketServer
}
