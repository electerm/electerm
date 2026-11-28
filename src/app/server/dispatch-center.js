/**
 * communication between webview and app
 * run functions in seprate process, avoid using electron.remote directly
 */

const fs = require('./fs')
const log = require('../common/log')
const fetch = require('./fetch')
const sync = require('./sync')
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
const wsDec = require('./ws-dec')

const { tokenElecterm } = process.env

function verify (req) {
  const { token: to } = req.query
  if (to !== tokenElecterm) {
    throw new Error('not valid request')
  }
  // The desktop backend receives the stored password hash, which /auth
  // validates. Standalone servers use the existing literal 'yes' flag.
  const locked = process.env.ELECTERM_DESKTOP_SESSION_PORT === '1'
    ? !!process.env.requireAuth
    : process.env.requireAuth === 'yes'
  if (locked && !globalState.authed) {
    throw new Error('auth required')
  }
}

const handlers = new Map(Object.entries({
  fetch,
  sync,
  fs,
  'create-terminal': createTerm,
  'test-terminal': testTerm,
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
  app.ws('/common/s', (ws, req) => {
    verify(req)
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
