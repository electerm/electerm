const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const { workerFixture } = require('../e2e/common/worker-fixture')

const source = readFileSync(join(__dirname, '../e2e/common/remote-home.js'), 'utf8')

function fixture ({ env = {}, target = {}, keyFile = 'ssh-ed25519 AAEC fixture' } = {}) {
  const connections = []
  const keyPaths = []
  const module = { exports: {} }
  runInNewContext(source, {
    module,
    Buffer,
    process: { platform: 'linux', env },
    require: name => ({
      'node:fs': { readFileSync: path => { keyPaths.push(path); return keyFile } },
      './worker-fixture': { workerFixture },
      '@electerm/ssh2': {
        Client: class {
          on (event, handler) {
            if (event === 'error') this.onError = handler
          }

          connect (opts) {
            connections.push(opts)
            // Stop before ready: no real SSH connection or remote command.
            this.onError(new Error('mock boundary'))
          }

          end () {}
        }
      },
      '@playwright/test': { test: { info: () => ({ outputPath: () => 'spec' }) } },
      './env': { TEST_HOST: '127.0.0.1', TEST_USER: 'etest', TEST_PORT: '2222', ...target },
      './isolated-data': { HOME_SEED_FILES: ['.bashrc'] }
    })[name]
  })
  return { connections, keyPaths, ...module.exports }
}

test('each parallel slot pins its own SSH account, listener, key and reset marker across retries', async () => {
  for (let i = 0; i < 4; i++) {
    const env = {
      E2E_WORKERS: '4',
      TEST_PARALLEL_INDEX: String(i),
      TEST_WORKER_INDEX: String(i + 4),
      E2E_RESET_DISPOSABLE_SSH_HOME: '1'
    }
    const target = { TEST_USER: 'etest' + i, TEST_PORT: String(2230 + i) }
    const { ensureFreshRemoteHome, connections, keyPaths, RESEED_COMMAND } = fixture({ env, target })
    await assert.rejects(ensureFreshRemoteHome(), /mock boundary/)
    assert.equal(connections[0].port, 2230 + i)
    assert.equal(connections[0].username, target.TEST_USER)
    assert.deepEqual(keyPaths, [`/etc/electerm-sshd-${i}/host_ed25519_key.pub`])
    const [guard] = RESEED_COMMAND.split('find .')
    assert.ok(guard.includes(`/etc/electerm-sshd-${i}/disposable-sshd-user`))
    assert.ok(guard.includes(`"etest${i}:$(id -u):/home/etest${i}"`))
    const other = fixture({ env, target: { ...target, TEST_PORT: String(2230 + (i + 1) % 4) } })
    await assert.rejects(other.ensureFreshRemoteHome(), /requires the local disposable/)
    assert.equal(other.connections.length, 0)
  }
})

test('unprovisioned slots cannot select a reset target', () => {
  for (const slot of ['-1', '2', '4', '0/../etest', '1; exit']) {
    assert.throws(() => workerFixture({ E2E_WORKERS: '2', TEST_PARALLEL_INDEX: slot }), /Invalid/)
  }
})

test('remote home reset is disabled by default and has an explicit opt-out', async () => {
  for (const env of [{}, { E2E_RESET_DISPOSABLE_SSH_HOME: '1', E2E_KEEP_REMOTE_HOME: '1' }]) {
    const { ensureFreshRemoteHome, connections } = fixture({ env })
    await ensureFreshRemoteHome()
    assert.equal(connections.length, 0)
  }
})

test('remote home reset refuses even opted-in targets outside the disposable fixture', async () => {
  for (const target of [{ TEST_HOST: 'elsewhere.invalid' }, { TEST_USER: 'other' }, { TEST_PORT: '22' }]) {
    const { ensureFreshRemoteHome, connections } = fixture({ target, env: { E2E_RESET_DISPOSABLE_SSH_HOME: '1' } })
    await assert.rejects(ensureFreshRemoteHome(), /requires the local disposable/)
    assert.equal(connections.length, 0)
  }
})

test('remote home reset pins the provisioned key and checks the home marker before deletion', async () => {
  const env = { E2E_RESET_DISPOSABLE_SSH_HOME: '1' }
  const wrong = fixture({ env, keyFile: 'unrecognized key' })
  await assert.rejects(wrong.ensureFreshRemoteHome(), /fixture host key/)
  assert.equal(wrong.connections.length, 0)

  const { ensureFreshRemoteHome, RESEED_COMMAND, connections } = fixture({ env })
  await assert.rejects(ensureFreshRemoteHome(), /mock boundary/)
  assert.equal(connections.length, 1)
  assert.equal(connections[0].hostVerifier(Buffer.from([0, 1, 2])), true)
  assert.equal(connections[0].hostVerifier(Buffer.from([0, 1, 3])), false)
  const [guard, deletion] = RESEED_COMMAND.split('find .')
  assert.ok(deletion)
  assert.match(guard, /pwd -P.*\/home\/etest/)
  assert.match(guard, /stat -c %u .*disposable-sshd-user/)
  assert.match(guard, /cat .*disposable-sshd-user.*id -u/)
})
