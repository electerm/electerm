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
const authorization = require('./desktop-authorization')
const wsDec = require('./ws-dec')

const { tokenElecterm } = process.env

function verify (req) {
  const { token: to } = req.query
  if (process.env.desktopDocumentAuth === '1') {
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
    ws.on('message', async (message) => {
      try {
        const msg = JSON.parse(message)
        const { action } = msg
        if (action === 'fetch') {
          fetch(ws, msg)
        } else if (action === 'sync') {
          sync(ws, msg)
        } else if (action === 'fs') {
          fs(ws, msg)
        } else if (action === 'create-terminal') {
          createTerm(ws, msg)
        } else if (action === 'test-terminal') {
          testTerm(ws, msg)
        } else if (action === 'manage-ssh-tunnel') {
          manageTunnel(ws, msg)
        } else if (action === 'resize-terminal') {
          resize(ws, msg)
        } else if (action === 'toggle-terminal-log') {
          toggleTerminalLog(ws, msg)
        } else if (action === 'toggle-terminal-log-timestamp') {
          toggleTerminalLogTimestamp(ws, msg)
        } else if (action === 'set-terminal-log-path') {
          setTerminalLogPath(ws, msg)
        } else if (action === 'start-terminal-log-file') {
          startTerminalLogFile(ws, msg)
        } else if (action === 'run-cmd') {
          runCmd(ws, msg)
        } else if (action === 'exec-cmd') {
          execCmd(ws, msg)
        }
      } catch (err) {
        log.error('common ws error', err)
      }
    })
  })
  // end
}

exports.verifyWs = verify
exports.initWs = initWs
