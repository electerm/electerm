/**
 * run cmd with terminal
 */

const { testConnection, terminal, terminals } = require('./session-process')

async function runCmd (ws, msg) {
  const { id, pid, cmd } = msg
  const term = terminals(pid)
  let txt = ''
  if (term) {
    txt = await term.runCmd(cmd, id)
  }
  ws.s({
    id,
    data: txt
  })
}

async function execCmd (ws, msg) {
  const { id, pid, cmd, timeoutMs } = msg
  const term = terminals(pid)
  if (!term || typeof term.execCommand !== 'function') {
    ws.s({
      id,
      error: {
        message: 'Exec channel not supported for this session type'
      }
    })
    return
  }
  try {
    const result = await term.execCommand(cmd, timeoutMs, id)
    ws.s({
      id,
      data: result
    })
  } catch (err) {
    ws.s({
      id,
      error: {
        message: err.message,
        stack: err.stack
      }
    })
  }
}

async function manageTunnel (ws, { id, pid, request, sshPageOwner }) {
  try {
    const term = terminals(pid)
    if (!term) throw new Error('SSH session disconnected')
    const data = await term.manageTunnel(request, id, ws, sshPageOwner)
    ws.s({ id, data })
  } catch (err) {
    ws.s({ id, error: { message: err.message } })
  }
}

function resize (ws, msg) {
  const { id, pid, cols, rows } = msg
  const term = terminals(pid)
  if (term) {
    term.resize(cols, rows, id)
  }
  ws.s({
    id,
    data: 'ok'
  })
}

function toggleTerminalLog (ws, msg) {
  const { id, pid } = msg
  const term = terminals(pid)
  if (term) {
    term.toggleTerminalLog(id)
  }
  ws.s({
    id,
    data: 'ok'
  })
}

function toggleTerminalLogTimestamp (ws, msg) {
  const { id, pid } = msg
  const term = terminals(pid)
  if (term) {
    term.toggleTerminalLogTimestamp(id)
  }
  ws.s({
    id,
    data: 'ok'
  })
}

function createTerm (ws, msg) {
  const { id, body } = msg
  terminal(body, ws, id, msg.sshPageOwner)
    .then(data => {
      ws.s({
        id,
        data
      })
    })
    .catch(err => {
      ws.s({
        id,
        error: {
          message: err.message,
          stack: err.stack
        }
      })
    })
}

function testTerm (ws, msg) {
  const { id, body } = msg
  testConnection(body, ws, id)
    .then(data => {
      if (data) {
        ws.s({
          id,
          data
        })
      } else {
        ws.s({
          id,
          error: {
            message: 'test failed',
            stack: 'test failed'
          }
        })
      }
    })
    .catch(err => {
      ws.s({
        id,
        error: {
          message: err.message || 'test failed',
          stack: err.stack || 'test failed'
        }
      })
    })
}

function setTerminalLogPath (ws, msg) {
  const { id, pid, logPath } = msg
  const term = terminals(pid)
  if (term) {
    term.setTerminalLogPath(id, logPath)
  }
  ws.s({
    id,
    data: 'ok'
  })
}

function startTerminalLogFile (ws, msg) {
  const { id, pid, logFilePath, addTimeStampToTermLog } = msg
  const term = terminals(pid)
  if (term) {
    term.startTerminalLogFile(id, logFilePath, addTimeStampToTermLog)
  }
  ws.s({
    id,
    data: 'ok'
  })
}

exports.createTerm = createTerm
exports.testTerm = testTerm
exports.manageTunnel = manageTunnel
exports.resize = resize
exports.runCmd = runCmd
exports.execCmd = execCmd
exports.toggleTerminalLog = toggleTerminalLog
exports.toggleTerminalLogTimestamp = toggleTerminalLogTimestamp
exports.setTerminalLogPath = setTerminalLogPath
exports.startTerminalLogFile = startTerminalLogFile
