// #5018: every fs.run call leaked a node-bash shell process.
//
// node-bash spawns a shell in its constructor and keeps it alive until
// dispose() is called. fs.run used invokeCommand() and never disposed, so a
// probe such as the local terminal info shell-version check
// (local-info-resolver.js) left a shell behind for the life of the app. On
// macOS ~/.bash_profile commonly does `exec /bin/zsh -l`, which is how the
// orphans showed up as `/bin/zsh -l`.
process.env.NODE_ENV = 'development'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const { fsExport: fs } = require('../../app/lib/fs')

function withFakeBash (t, { reject = false } = {}) {
  const state = { created: 0, disposed: 0, commands: [], options: null }
  class FakeBash {
    constructor (options) {
      state.created++
      state.options = options
    }

    invokeCommand (cmd) {
      state.commands.push(cmd)
      if (reject) return Promise.reject(new Error('command failed'))
      return Promise.resolve({ stdout: Buffer.from('out\n') })
    }

    dispose () {
      state.disposed++
      return Promise.resolve()
    }
  }
  const originalLoad = Module._load
  Module._load = function (request) {
    if (request === 'node-bash') return { Bash: FakeBash }
    return originalLoad.apply(this, arguments)
  }
  t.after(() => { Module._load = originalLoad })
  return state
}

describe('fs.run', () => {
  test('disposes the node-bash shell after the command (#5018)', async (t) => {
    const state = withFakeBash(t)
    const out = await fs.run('echo hi')
    assert.equal(out, 'out\n')
    assert.equal(state.created, 1)
    assert.equal(state.disposed, 1)
    assert.deepEqual(state.commands, ['echo hi'])
    assert.deepEqual(state.options, { executableOptions: { '--login': true } })
  })

  test('disposes the node-bash shell when the command rejects', async (t) => {
    const state = withFakeBash(t, { reject: true })
    await assert.rejects(fs.run('false'), /command failed/)
    assert.equal(state.disposed, 1)
  })
})
