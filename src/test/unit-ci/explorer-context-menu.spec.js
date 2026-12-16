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

test('send EOF to PowerShell before waiting for the menu status', async () => {
  let ended = false
  function run () {
    const pending = Promise.resolve().then(() => {
      assert.equal(ended, true)
      return { stdout: 'absent\r\n' }
    })
    pending.child = { stdin: { end: () => { ended = true } } }
    return pending
  }
  await explorerContextMenu('status', true, { platform: 'win32', exe, run })
})

test('install, detect, repair and remove both verbs in an isolated HKCU key', {
  skip: process.platform !== 'win32'
}, async t => {
  const root = `Software\\ElectermMenuTest-${randomUUID()}`
  // Redirect every registry operation away from Explorer's live keys.
  function run (program, args, options) {
    assert.doesNotMatch(args.at(-1), /Convert(?:From|To)-Json/i)
    for (const name of ['ELECTERM_FOLDER_KEY', 'ELECTERM_BACKGROUND_KEY']) {
      options.env[name] = root + '\\' + options.env[name]
    }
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
