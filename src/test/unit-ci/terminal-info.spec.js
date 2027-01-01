const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

const resolver = (host, platform, fs) => load('../components/terminal-info/local-info-resolver', host, {
  '../../common/constants': platform,
  '../../common/fs': fs
})

test('local info reads the selected tab shell and gracefully handles a missing desktop bridge', async () => {
  const commands = []
  const host = {
    pre: {},
    store: {
      getTabs: () => [{ id: 'other' }, { id: 'local', execMac: '/bin/zsh' }],
      config: { execMac: '/bin/bash' }
    }
  }
  const resolve = await resolver(host, { isMac: true }, {
    async run (command) {
      commands.push(command)
      return 'zsh 5.9\nextra details'
    }
  })
  assert.equal(await resolve('local'), null)
  assert.equal(commands.length, 0)
  host.pre.osInfo = () => [
    { k: 'hostname', v: '"test-machine"' },
    { k: 'version', v: 'Test OS' },
    { k: 'arch', v: '["arm64","test"]' }
  ]
  assert.deepEqual({ ...await resolve('local') }, {
    os: 'macOS Test OS',
    hostname: 'test-machine',
    kernel: '',
    arch: 'arm64 test',
    shell: 'zsh',
    shellVersion: 'zsh 5.9'
  })
  assert.deepEqual(commands, ["'/bin/zsh' --version"])
})

test('Windows local info keeps OS and shell details when shell version probing is unavailable', async () => {
  const resolve = await resolver({
    pre: { osInfo: () => [{ k: 'release', v: '10.0.22631' }] },
    store: { config: { execWindows: 'powershell' } }
  }, { isWin: true }, {})
  const info = await resolve('local')
  assert.equal(info.os, 'Windows 11 (10.0.22631)')
  assert.equal(info.kernel, 'Windows NT 10.0.22631')
  assert.equal(info.shell, 'powershell')
  assert.equal(info.shellVersion, '')
})
