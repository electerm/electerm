const fs = require('fs')
const os = require('os')
const path = require('path')
const { exec } = require('child_process')
const uid = require('../common/uid')
const { Server, utils } = require('@electerm/ssh2')

// The shipped test/test credentials rooted at $HOME handed anyone who could
// reach the port a shell as the electerm user. Same treatment as the FTP
// widget: safe defaults for new instances, and saved instances still carrying
// the old password refuse to start. Keep in sync with widget-local-ftp-server.js.
const SHARE_DIR = path.join(os.homedir(), 'electerm-ssh-share')
const LEGACY_PASSWORD = 'test'
const WILDCARD_BINDS = ['', '0.0.0.0', '::', '[::]']

function isWildcardBind (host) {
  return WILDCARD_BINDS.includes(host)
}

function isHomeDir (dir) {
  return path.resolve(String(dir || '')) === path.resolve(os.homedir())
}

function urlHost (host) {
  const bare = host.replace(/^\[(.*)\]$/, '$1')
  return bare.includes(':') ? `[${bare}]` : bare
}

const widgetInfo = {
  name: 'SSH Server',
  description: 'A local SSH server (backed by @electerm/ssh2) for quickly testing SSH/SFTP connections against this machine.',
  version: '1.0.0',
  author: 'ZHAO Xudong',
  type: 'instance',
  builtin: true,
  configs: [
    {
      name: 'host',
      type: 'string',
      default: '127.0.0.1',
      description: 'The IP address to bind the SSH server to (default: loopback only; a wildcard bind exposes SSH to the LAN)'
    },
    {
      name: 'port',
      type: 'number',
      default: 22225,
      description: 'The port number to listen on'
    },
    {
      name: 'username',
      type: 'string',
      default: 'test',
      description: 'Username for SSH authentication'
    },
    {
      name: 'password',
      type: 'string',
      default: '',
      showGenerator: true,
      description: 'Password for SSH authentication. Generated and remembered on first start; the old shipped default is rejected.'
    },
    {
      name: 'directory',
      type: 'string',
      default: SHARE_DIR,
      description: 'Directory exposed over SFTP and used as the shell/exec working directory (default: ~/electerm-ssh-share, not the whole home directory)'
    },
    {
      name: 'enableShell',
      type: 'boolean',
      default: false,
      description: 'Allow an interactive shell. Off by default: a shell runs commands as the electerm user with the app\'s environment, so SFTP alone is the safer way to test a connection.'
    },
    {
      name: 'enableExec',
      type: 'boolean',
      default: false,
      description: 'Allow running a single command over SSH. Off by default for the same reason as the interactive shell.'
    },
    {
      name: 'autoRun',
      type: 'boolean',
      default: false,
      description: 'Automatically start this SSH server when the app launches'
    }
  ]
}

function getDefaultConfig () {
  return widgetInfo.configs.reduce((acc, config) => {
    acc[config.name] = config.default
    return acc
  }, {})
}

const noop = () => {}

function getDefaultShell () {
  if (process.platform === 'win32') {
    return process.env.COMSPEC || 'powershell.exe'
  }
  return process.env.SHELL || '/bin/bash'
}

// SFTP subsystem confined to rootDir, mirrors src/test/integration/lib/ssh-test-server.js
function attachSftp (sftp, rootDir) {
  const { STATUS_CODE } = utils.sftp
  let handleCount = 0
  const openFiles = new Map()
  const openDirs = new Map()

  const realRoot = fs.realpathSync(rootDir)
  const escapeError = () => {
    const err = new Error('path escapes root')
    err.code = 'EACCES'
    return err
  }
  const fail = (reqID, err) => {
    const code = err && err.code
    sftp.status(reqID, code === 'ENOENT'
      ? STATUS_CODE.NO_SUCH_FILE
      : code === 'EACCES' ? STATUS_CODE.PERMISSION_DENIED : STATUS_CODE.FAILURE)
  }
  // confine() throws, and these handlers run inside ssh2's EventEmitter emit,
  // so an exception would unwind through the packet parser and leave the client
  // waiting for a reply that never comes. Answer with a status instead.
  const guard = (name, fn) => sftp.on(name, (reqID, ...args) => {
    try {
      fn(reqID, ...args)
    } catch (err) {
      fail(reqID, err)
    }
  })
  const confine = (p) => {
    // A Windows client may send backslashes. Fold them before normalizing so
    // posix.normalize collapses '..' the same way path.join will on Windows;
    // otherwise '..\..' survives normalization as one literal name.
    const rel = path.posix.normalize(`/${String(p || '/').replace(/\\/g, '/')}`)
    const abs = path.join(rootDir, rel)
    if (abs !== rootDir && !abs.startsWith(rootDir + path.sep)) {
      throw escapeError()
    }
    // A symlink inside the share must not hand out files outside it. Resolve the
    // nearest existing ancestor so a file that does not exist yet can be created.
    let cur = abs
    while (!fs.existsSync(cur)) {
      const parent = path.dirname(cur)
      if (parent === cur) {
        break
      }
      cur = parent
    }
    const real = fs.realpathSync(cur)
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      throw escapeError()
    }
    return abs
  }
  const toAttrs = (st) => ({
    mode: st.mode,
    uid: st.uid,
    gid: st.gid,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000)
  })

  const modeFileType = (mode) => {
    const t = mode & 0o170000
    return t === 0o040000 ? 'd' : t === 0o120000 ? 'l' : '-'
  }

  const modeToPermStr = (mode) => {
    const part = (r, w, x) =>
      (mode & r ? 'r' : '-') + (mode & w ? 'w' : '-') + (mode & x ? 'x' : '-')
    return modeFileType(mode) +
      part(0o400, 0o200, 0o100) +
      part(0o040, 0o020, 0o010) +
      part(0o004, 0o002, 0o001)
  }

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  // ls-style longname: drwxr-xr-x 1 uid gid size mtime name
  const toLongname = (name, st) => {
    const d = new Date(st.mtimeMs)
    const time = `${months[d.getMonth()]} ${String(d.getDate()).padStart(2)}` +
      ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    return `${modeToPermStr(st.mode)}  1 ${st.uid} ${st.gid} ${st.size} ${time} ${name}`
  }

  sftp.on('REALPATH', (reqID, p) => {
    sftp.name(reqID, [{ filename: path.posix.normalize(`/${p || '/'}`), longname: '', attrs: {} }])
  })

  guard('STAT', (reqID, p) => {
    fs.stat(confine(p), (err, st) => {
      if (err) return fail(reqID, err)
      sftp.attrs(reqID, toAttrs(st))
    })
  })

  guard('LSTAT', (reqID, p) => {
    fs.lstat(confine(p), (err, st) => {
      if (err) return fail(reqID, err)
      sftp.attrs(reqID, toAttrs(st))
    })
  })

  guard('OPENDIR', (reqID, p) => {
    const dirPath = confine(p)
    fs.readdir(dirPath, { withFileTypes: true }, (err, entries) => {
      if (err) return fail(reqID, err)
      const handle = Buffer.from(`dir-${++handleCount}`)
      openDirs.set(handle.toString(), { entries, dirPath, sent: false })
      sftp.handle(reqID, handle)
    })
  })

  sftp.on('READDIR', (reqID, handle) => {
    const dir = openDirs.get(handle.toString())
    if (!dir) return sftp.status(reqID, STATUS_CODE.FAILURE)
    if (dir.sent) return sftp.status(reqID, STATUS_CODE.EOF)
    dir.sent = true
    Promise.all(dir.entries.map(en => {
      return new Promise(resolve => {
        fs.lstat(path.join(dir.dirPath, en.name), (err, st) => {
          if (err) {
            return resolve({
              filename: en.name,
              longname: en.name,
              attrs: {}
            })
          }
          resolve({
            filename: en.name,
            longname: toLongname(en.name, st),
            attrs: toAttrs(st)
          })
        })
      })
    }))
      .then(names => sftp.name(reqID, names))
  })

  guard('OPEN', (reqID, filename, pflags) => {
    const flags = utils.sftp.flagsToString(pflags)
    fs.open(confine(filename), flags, (err, fd) => {
      if (err) return fail(reqID, err)
      const handle = Buffer.from(`file-${++handleCount}`)
      openFiles.set(handle.toString(), { fd })
      sftp.handle(reqID, handle)
    })
  })

  sftp.on('READ', (reqID, handle, offset, len) => {
    const f = openFiles.get(handle.toString())
    if (!f) return sftp.status(reqID, STATUS_CODE.FAILURE)
    const buf = Buffer.alloc(len)
    fs.read(f.fd, buf, 0, len, offset, (err, bytesRead) => {
      if (err) return sftp.status(reqID, STATUS_CODE.FAILURE)
      if (bytesRead === 0) return sftp.status(reqID, STATUS_CODE.EOF)
      sftp.data(reqID, buf.slice(0, bytesRead))
    })
  })

  sftp.on('WRITE', (reqID, handle, offset, data) => {
    const f = openFiles.get(handle.toString())
    if (!f) return sftp.status(reqID, STATUS_CODE.FAILURE)
    fs.write(f.fd, data, 0, data.length, offset, (err) => {
      if (err) return sftp.status(reqID, STATUS_CODE.FAILURE)
      sftp.status(reqID, STATUS_CODE.OK)
    })
  })

  sftp.on('CLOSE', (reqID, handle) => {
    const key = handle.toString()
    const f = openFiles.get(key)
    openFiles.delete(key)
    openDirs.delete(key)
    if (!f) return sftp.status(reqID, STATUS_CODE.OK)
    fs.close(f.fd, () => sftp.status(reqID, STATUS_CODE.OK))
  })

  guard('REMOVE', (reqID, p) => {
    fs.unlink(confine(p), (err) => {
      if (err) return fail(reqID, err)
      sftp.status(reqID, STATUS_CODE.OK)
    })
  })

  guard('MKDIR', (reqID, p) => {
    fs.mkdir(confine(p), { recursive: true }, (err) => {
      if (err) return fail(reqID, err)
      sftp.status(reqID, STATUS_CODE.OK)
    })
  })
}

function widgetRun (instanceConfig, ctx = {}) {
  const { log = noop, event = noop } = ctx
  const config = { ...getDefaultConfig(), ...instanceConfig }
  const directory = path.resolve(String(config.directory || SHARE_DIR))
  const instanceId = uid()
  let server = null
  const activePtys = new Set()
  // ssh2 only reports the peer address on the connection event, and the auth
  // handler runs against the same client object, so carry it across here
  const clientIps = new WeakMap()

  const attachSession = (client) => {
    const from = clientIps.get(client)
    client.on('session', (accept) => {
      const session = accept()
      let ptyCols = 80
      let ptyRows = 24
      let term = null

      session.on('pty', (acceptPty, rejectPty, info) => {
        if (info) {
          ptyCols = info.cols || ptyCols
          ptyRows = info.rows || ptyRows
        }
        if (acceptPty) acceptPty()
      })

      session.on('window-change', (acceptChange, rejectChange, info) => {
        if (term && info) {
          term.resize(info.cols, info.rows)
        }
        if (acceptChange) acceptChange()
      })

      session.on('shell', (acceptShell, rejectShell) => {
        if (!config.enableShell) {
          event({
            type: 'shell',
            ok: false,
            from,
            msg: 'interactive shell is disabled'
          })
          if (rejectShell) rejectShell()
          return
        }
        const stream = acceptShell()
        event({
          type: 'shell',
          ok: true,
          from,
          msg: `interactive shell (${ptyCols}x${ptyRows})`
        })
        const pty = require('node-pty')
        term = pty.spawn(getDefaultShell(), [], {
          name: 'xterm-256color',
          cols: ptyCols,
          rows: ptyRows,
          cwd: directory,
          env: process.env
        })
        activePtys.add(term)
        term.onData(data => stream.write(data))
        stream.on('data', data => term.write(data.toString('utf8')))
        stream.on('close', () => term && term.kill())
        term.onExit(({ exitCode }) => {
          activePtys.delete(term)
          stream.exit(exitCode || 0)
          stream.end()
        })
      })

      session.on('exec', (acceptExec, rejectExec, info) => {
        if (!config.enableExec) {
          event({
            type: 'exec',
            ok: false,
            from,
            msg: 'exec is disabled'
          })
          if (rejectExec) rejectExec()
          return
        }
        const stream = acceptExec()
        event({
          type: 'exec',
          ok: true,
          from,
          msg: info && info.command
        })
        exec(info.command, { cwd: directory, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (stdout) stream.write(stdout)
          if (stderr) stream.stderr.write(stderr)
          const code = err && typeof err.code === 'number' ? err.code : (err ? 1 : 0)
          stream.exit(code)
          stream.end()
        })
      })

      session.on('sftp', (acceptSftp) => {
        event({
          type: 'sftp',
          ok: true,
          from,
          msg: 'SFTP subsystem'
        })
        attachSftp(acceptSftp(), directory)
      })
    })
  }

  const start = async () => {
    if (server) {
      throw new Error('Server is already running')
    }

    const bindHost = String(config.host || '').trim() || '127.0.0.1'
    if (!config.password) {
      throw new Error('Set an SSH password before starting the server')
    }
    if (config.password === LEGACY_PASSWORD) {
      throw new Error('The shipped default SSH password is no longer accepted; generate a new one')
    }
    if (isWildcardBind(bindHost)) {
      log('warn', `${widgetInfo.name} is binding to all interfaces; anyone who can reach the port can try to log in`)
    }
    if (isHomeDir(directory)) {
      log('warn', `${widgetInfo.name} is serving the whole home directory`)
    }
    if (config.enableShell || config.enableExec) {
      log('warn', `${widgetInfo.name} grants command execution as the electerm user`)
    }
    // Windows rejects recursive mkdir on an existing drive root.
    const share = fs.statSync(directory, { throwIfNoEntry: false })
    if (!share) {
      fs.mkdirSync(directory, { recursive: true })
    } else if (!share.isDirectory()) {
      throw new Error('The SSH share path must be a directory')
    }

    const credentials = `${encodeURIComponent(config.username)}:${encodeURIComponent(config.password)}`
    const params = new URLSearchParams()
    if (credentials.includes('%')) params.set('encodedUserInfo', '1')
    // Quick Connect otherwise opens a shell before the file manager and
    // closes the whole connection when a file-only server declines it.
    if (!config.enableShell) params.set('opts', JSON.stringify({ enableSsh: false }))
    const query = params.toString()
    const { private: hostKey } = utils.generateKeyPairSync('ed25519')

    return new Promise((resolve, reject) => {
      server = new Server({ hostKeys: [hostKey] }, (client) => {
        client.on('authentication', (ctx) => {
          const from = clientIps.get(client)
          if (ctx.method === 'password' &&
            ctx.username === config.username &&
            ctx.password === config.password) {
            event({
              type: 'auth',
              ok: true,
              from,
              msg: `user ${ctx.username} accepted`
            })
            ctx.accept()
            return
          }
          event({
            type: 'auth',
            ok: false,
            from,
            msg: `user ${ctx.username} rejected (method ${ctx.method})`
          })
          ctx.reject(['password'])
        })
        client.on('ready', () => {
          event({
            type: 'session',
            ok: true,
            from: clientIps.get(client),
            msg: 'authenticated, session ready'
          })
          attachSession(client)
        })
        client.on('error', (err) => {
          event({
            type: 'error',
            ok: false,
            from: clientIps.get(client),
            msg: err && err.message ? err.message : String(err)
          })
        })
      })

      server.on('connection', (client, info) => {
        clientIps.set(client, info && info.ip)
        event({
          type: 'connect',
          ok: true,
          from: info && info.ip,
          msg: `client from ${info && info.ip}:${info && info.port}`
        })
      })

      server.once('error', reject)
      server.listen(config.port, bindHost, () => {
        server.removeListener('error', reject)
        // port 0 is used by tests; the real port is only known once bound
        const boundPort = server.address().port
        const baseUrl = `ssh://${urlHost(bindHost)}:${boundPort}`
        // The copyable URL keeps the credentials; the status message and
        // console log must not leak them into notifications or log files.
        const url = `ssh://${credentials}@${urlHost(bindHost)}:${boundPort}${query ? '?' + query : ''}`
        const serverInfo = {
          url,
          path: directory
        }
        const msg = `${widgetInfo.name} is running at ${baseUrl}`
        log('info', `sftp/shell root: ${directory}`)
        console.log(msg)
        console.log(`Serving directory (SFTP/shell cwd): ${directory}`)
        resolve({ serverInfo, msg, success: true })
      })
    })
  }

  const stop = () => {
    return new Promise((resolve, reject) => {
      for (const term of activePtys) {
        term.kill()
      }
      activePtys.clear()
      if (server) {
        server.close((err) => {
          if (err) return reject(err)
          console.log(`${widgetInfo.name} has been stopped`)
          server = null
          resolve()
        })
      } else {
        console.log(`${widgetInfo.name} is not running`)
        resolve()
      }
    })
  }

  return {
    instanceId,
    start,
    stop
  }
}

module.exports = {
  widgetInfo,
  widgetRun
}
