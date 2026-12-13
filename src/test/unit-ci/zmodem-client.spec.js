process.env.NODE_ENV = 'development'

const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { fsExport } = require('../../app/lib/fs')

let ZmodemClient
let picker
before(async () => {
  global.window = {
    pre: { isWin: process.platform === 'win32' },
    api: { openDialog: options => picker(options) },
    translate: key => key,
    localStorage: { getItem: () => '', setItem: () => {} }
  }
  // Skip the renderer's image imports and upload-only file helpers.
  const stubs = {
    '../../common/constants.js': 'export const transferTypeMap = {}',
    '../sftp/file-read.js': 'export const getLocalFileInfo = () => {}'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
      return next(name, context)
    }
  })
  try {
    ;({ ZmodemClient } = await import('../../client/components/terminal/zmodem-client.js'))
  } finally {
    hook.deregister()
  }
})

function setup (t, directory) {
  const bookmark = { id: 'one', zmodemDownloadDirectory: directory }
  const tab = { ...bookmark, from: 'bookmarks', srcId: bookmark.id }
  window.store = { bookmarks: [bookmark] }
  window.fs = { statAsync: fsExport.statAsync, access: fsExport.access }
  picker = t.mock.fn(async () => ['manual'])
  const client = new ZmodemClient({ props: { tab } })
  const sent = []
  client.sendToServer = msg => sent.push(msg)
  t.after(() => client.destroy())
  return { client, sent, bookmark, tab }
}

test('sz reuses a writable bookmark directory across downloads without prompting', async t => {
  const { client, sent } = setup(t, tmpdir())
  await client.onReceiveStart()
  client.onSessionEnd()
  await client.onReceiveStart()
  assert.deepEqual(sent, Array(2).fill({ event: 'set-save-path', path: tmpdir() }))
  assert.equal(picker.mock.callCount(), 0)
})

for (const [reason, directory, change] of [
  ['unset', ''],
  ['relative', '.'],
  ['missing', path.join(tmpdir(), 'missing-directory')],
  ['a file', __filename],
  ['unwritable', tmpdir(), () => { window.fs.access = async () => { throw new Error('EACCES') } }],
  ['cleared', tmpdir(), ({ bookmark }) => { bookmark.zmodemDownloadDirectory = '' }],
  ['a history entry', tmpdir(), ({ tab }) => { delete tab.from }]
]) {
  test('sz asks for a folder when the destination is ' + reason, async t => {
    const session = setup(t, directory)
    change?.(session)
    const { client, sent } = session
    await client.onReceiveStart()
    assert.deepEqual(sent, [{ event: 'set-save-path', path: 'manual' }])
    assert.equal(picker.mock.callCount(), 1)
  })
}

test('an explicit one-shot destination takes precedence over the bookmark', async t => {
  const { client, sent } = setup(t, tmpdir())
  client.setMcpSelection({ saveFolder: 'approved' })
  await client.onReceiveStart()
  assert.deepEqual(sent, [{ event: 'set-save-path', path: 'approved' }])
  assert.equal(picker.mock.callCount(), 0)
})

test('cancelling the fallback picker ends the receive session', async t => {
  const { client, sent } = setup(t, __filename)
  picker = async () => undefined
  await client.onReceiveStart()
  assert.deepEqual(sent, [{ event: 'cancel' }])
  assert.equal(client.isActive, false)
})
