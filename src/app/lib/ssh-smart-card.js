const { spawn } = require('node:child_process')
const path = require('node:path')
const { createAgent } = require('@electerm/ssh2')
const { fingerprint } = require('../server/session-ssh/agent')
const { agentSocket } = require('../common/ssh-paths')

async function listAgentIdentities (setting) {
  if (setting != null && typeof setting !== 'string') throw new Error('Expected an SSH agent path')
  const socket = agentSocket(setting)
  if (!socket) throw new Error('Set the SSH agent path or start Electerm with SSH_AUTH_SOCK.')
  const agent = createAgent(socket)
  // A socket can accept the connection without answering. Close the
  // stream as well as ending the wait in the picker.
  const getStream = agent.getStream.bind(agent)
  agent.getStream = callback => getStream((err, stream) => {
    stream?.setTimeout(10000, () => stream.destroy(new Error('SSH agent timed out')))
    callback(err, stream)
  })
  const keys = await new Promise((resolve, reject) => {
    agent.getIdentities((err, keys) => {
      if (err) reject(err)
      else resolve(keys)
    })
  })
  return {
    canManage: process.platform !== 'win32' && socket === process.env.SSH_AUTH_SOCK,
    identities: keys.map(key => ({
      fingerprint: fingerprint(key),
      type: key.type,
      comment: String(key.comment || '')
    }))
  }
}

// Never send a PIN to a socket supplied by a bookmark. Only the desktop
// session's own agent can receive provider operations. The main process
// obtains the library path directly from the native picker.
async function changeProvider (chooseFile, action, pin = '') {
  const socket = process.env.SSH_AUTH_SOCK
  if (process.platform === 'win32' || !socket) throw new Error('Requires a local OpenSSH agent on macOS or Linux')
  if (action !== 'load' && action !== 'unload') throw new Error('Unknown PKCS#11 action')
  if (typeof pin !== 'string' || /[\r\n\0]/.test(pin)) throw new Error('Invalid PIN')
  const file = await chooseFile()
  if (!file) return false
  if (!path.isAbsolute(file)) throw new Error('Expected an absolute PKCS#11 provider path')
  const load = action === 'load'
  return new Promise((resolve, reject) => {
    // Without a controlling tty ssh-add reads one PIN from stdin. Keep it
    // out of process arguments, environment variables and diagnostic output.
    const child = spawn('/usr/bin/ssh-add', [load ? '-s' : '-e', file], {
      detached: true,
      env: { SSH_AUTH_SOCK: socket, SSH_ASKPASS_REQUIRE: 'never' },
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 60000
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) return resolve(true)
      if (signal) return reject(new Error('ssh-add was interrupted. Refresh the key list before retrying.'))
      reject(new Error(load
        ? 'Could not load the card. Check the agent, allowed provider path and PIN before retrying.'
        : 'Could not unload the card. Choose the same provider used to load it.'))
    })
    // ssh-add can exit before reading stdin when the agent is unavailable.
    child.stdin.on('error', err => { if (err.code !== 'EPIPE') reject(err) })
    child.stdin.end(load ? pin + '\n' : '')
  })
}

module.exports = { listAgentIdentities, changeProvider }
