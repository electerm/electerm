const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { promisify } = require('node:util')
const execFile = promisify(require('node:child_process').execFile)
const { explorerContextMenu, menuEntries } = require('../../app/lib/explorer-context-menu')

const exe = "C:\\Program Files\\测试 & O'Brien\\electerm.exe"

test('Explorer opens a local tab for the selected folder or the current background', () => {
  assert.deepEqual(menuEntries(exe), [
    {
      key: 'Software\\Classes\\Directory\\shell\\Electerm.OpenHere',
      command: `"${exe}" --tp local --init-folder "%1\\."`
    },
    {
      key: 'Software\\Classes\\Directory\\Background\\shell\\Electerm.OpenHere',
      command: `"${exe}" --tp local --init-folder "%V\\."`
    }
  ])
})

test('only packaged Windows builds can change the menu', async () => {
  const options = { platform: 'win32', run: assert.fail }
  for (const action of ['status', 'install', 'uninstall']) {
    assert.equal(await explorerContextMenu(action, true, { ...options, platform: 'linux' }), null)
    assert.equal(await explorerContextMenu(action, false, options), null)
  }
  await assert.rejects(explorerContextMenu('other', true, options), /Invalid context menu action/)
})

test('registry launch errors and failed writes reach the settings panel', async () => {
  for (const [action, code] of [['status', 'ENOENT'], ['install', 1]]) {
    const run = async () => { throw Object.assign(new Error('failed'), { code }) }
    await assert.rejects(explorerContextMenu(action, true, { platform: 'win32', exe, run }), { code })
  }
})

test('install, detect, repair and remove both verbs in an isolated HKCU key', {
  skip: process.platform !== 'win32'
}, async t => {
  const root = `Software\\ElectermMenuTest-${randomUUID()}`
  // Redirect every registry operation away from Explorer's live keys.
  function run (program, args, options) {
    assert.match(program, /\\System32\\reg\.exe$/i)
    assert.ok(args[1].startsWith('HKCU\\Software\\Classes\\'))
    args[1] = 'HKCU\\' + root + args[1].slice(4)
    return execFile(program, args, options)
  }
  const menu = (action, target = exe) => explorerContextMenu(action, true, { exe: target, run })
  const absent = { installed: false, present: false }
  const installed = { installed: true, present: true }
  const stale = { installed: false, present: true }
  const remove = key => execFile('reg.exe', ['delete', 'HKCU\\' + root + key, '/f'], { windowsHide: true })
  t.after(() => remove(''))
  assert.deepEqual(await menu('status'), absent)
  assert.deepEqual(await menu('install'), installed)
  assert.deepEqual(await menu('status'), installed)
  assert.deepEqual(await menu('status', 'C:\\moved\\electerm.exe'), stale)
  await remove('\\' + menuEntries(exe)[0].key)
  assert.deepEqual(await menu('status'), stale)
  assert.deepEqual(await menu('install'), installed)
  assert.deepEqual(await menu('uninstall'), absent)
  assert.deepEqual(await menu('uninstall'), absent)
  assert.deepEqual(await menu('status'), absent)
})
