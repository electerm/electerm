const { test } = require('node:test')
const assert = require('node:assert/strict')

global.window = { et: { isWin: false, isMac: true } }

const load = () => import('../../client/components/terminal/startup-directory.js')

test('a saved reload cwd wins over every configured directory', async () => {
  const { getStartupDirectory } = await load()
  const tab = {
    type: 'local',
    startDirectory: '/remote',
    startDirectoryLocal: '/bookmark',
    _reloadState: { cwd: '/saved', screen: 'large screen state' }
  }
  assert.equal(getStartupDirectory({
    tab,
    config: { restoreTerminalSessionOnReload: true, startDirectoryLocal: '/global' },
    local: true,
    initFolder: '/cli'
  }), '/saved')
})

test('reload only applies when the session restore setting is on', async () => {
  const { getStartupDirectory } = await load()
  const tab = { type: 'local', startDirectoryLocal: '/bookmark', _reloadState: { cwd: '/saved' } }
  assert.equal(getStartupDirectory({
    tab,
    config: { restoreTerminalSessionOnReload: false },
    local: true
  }), '/bookmark')
})

test('reload only applies to a restorable shell tab', async () => {
  const { getStartupDirectory } = await load()
  assert.equal(getStartupDirectory({
    tab: { type: 'local', startDirectoryLocal: '/bookmark', _reloadState: { cwd: '/saved' } },
    config: { restoreTerminalSessionOnReload: true },
    local: true,
    restorable: false
  }), '/bookmark')
})

test('local and remote directory fields stay separate', async () => {
  const { getStartupDirectory } = await load()
  assert.equal(getStartupDirectory({
    tab: { type: 'ssh', startDirectory: '/remote', startDirectoryLocal: '/local' },
    config: { startDirectoryLocal: '/global' },
    local: false,
    initFolder: '/cli'
  }), '/remote')
  assert.equal(getStartupDirectory({
    tab: { type: 'local', startDirectory: '/remote' },
    config: { startDirectoryLocal: '/global' },
    local: true,
    initFolder: '/cli'
  }), '/global')
  assert.equal(getStartupDirectory({
    tab: { type: 'local' },
    config: {},
    local: true,
    initFolder: '/cli'
  }), '/cli')
  assert.equal(getStartupDirectory({
    tab: { type: 'local' },
    config: {},
    local: true
  }), '')
})

test('a missing or blank configured directory never becomes a command', async () => {
  const { getStartupDirectory } = await load()
  assert.equal(getStartupDirectory({ tab: {}, config: {}, local: true, initFolder: '' }), '')
  assert.equal(getStartupDirectory({ tab: { startDirectory: '' }, config: {}, local: false }), '')
})
