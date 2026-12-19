/**
 * communication between webview and app
 * run functions in seprate process, avoid using electron.remote directly
 */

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
} = require('./terminal-api')
const globalState = require('./global-state')
const authorization = require('./desktop-authorization')
const wsDec = require('./ws-dec')

const { tokenElecterm } = process.env

function verify (req, documentId) {
  const { token: to } = req.query
  if (process.env.desktopDocumentAuth === '1') {
    if (documentId && to !== documentId) throw new Error('not valid request')
    if (!authorization.isAuthorized(to)) throw new Error('auth required')
    return to
  }
  if (to !== tokenElecterm) {
    throw new Error('not valid request')
  }
  if (process.env.requireAuth === 'yes' && !globalState.authed) {
    throw new Error('auth required')
  }
}

const handlers = new Map(Object.entries({
  fetch: (peer, msg) => require('./fetch')(peer, msg),
  sync: (peer, msg) => require('./sync')(peer, msg),
  fs: (peer, msg) => require('./fs')(peer, msg),
  'create-terminal': createTerm,
  'test-terminal': testTerm,
  'ssh-algorithms': (peer, { id }) => peer.s({ id, data: require('./ssh2-supported').algorithmChoices() }),
  'supported-encodings': (peer, { id, labels }) => {
    const iconv = require('iconv-lite')
    const data = labels.filter(label => typeof label === 'string' && iconv.encodingExists(label))
    peer.s({ id, data })
  },
  'manage-ssh-tunnel': manageTunnel,
  'resize-terminal': resize,
  'toggle-terminal-log': toggleTerminalLog,
  'toggle-terminal-log-timestamp': toggleTerminalLogTimestamp,
  'set-terminal-log-path': setTerminalLogPath,
  'start-terminal-log-file': startTerminalLogFile,
  'run-cmd': runCmd,
  'exec-cmd': execCmd
}))

async function dispatchCommon (peer, msg) {
  // A host-key or MFA reply has no action and belongs to the peer's
  // one-shot prompt listener.
  if (!msg?.action) return
  try {
    const handle = handlers.get(msg.action)
    if (!handle) throw new Error('Unknown common action')
    await handle(peer, msg)
  } catch (err) {
    peer.s({ id: msg.id, error: { message: err.message } })
  }
}

const initWs = function (app) {
  const sockets = new Set()
  authorization.on('revoke', id => {
    for (const ws of sockets) {
      if (ws.documentId === id) ws.terminate()
    }
  })
  app.ws('/common/s', (ws, req) => {
    try {
      ws.documentId = verify(req)
    } catch (err) {
      ws.close(1008, err.message)
      return
    }
    if (ws.documentId) {
      sockets.add(ws)
      ws.once('close', () => sockets.delete(ws))
    }
    wsDec(ws)
    ws.on('message', message => {
      try {
        dispatchCommon(ws, JSON.parse(message))
      } catch (err) {
        log.error('common ws error', err)
      }
    })
  })
}

exports.verifyWs = verify
exports.initWs = initWs
exports.dispatchCommon = dispatchCommon
