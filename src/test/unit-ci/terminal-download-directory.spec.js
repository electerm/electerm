process.env.NODE_ENV = 'development'

const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { fsExport } = require('../../app/lib/fs')

const clients = {}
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
    clients.sz = (await import('../../client/components/terminal/zmodem-client.js')).ZmodemClient
    clients.tsz = (await import('../../client/components/terminal/trzsz-client.js')).TrzszClient
  } finally {
    hook.deregister()
  }
})

function setup (t, Client, directory) {
  const bookmark = { id: 'one', zmodemDownloadDirectory: directory }
  const tab = { ...bookmark, from: 'bookmarks', srcId: bookmark.id }
  window.store = { bookmarks: [bookmark] }
  window.fs = { statAsync: fsExport.statAsync, access: fsExport.access }
  picker = t.mock.fn(async () => ['manual'])
  const client = new Client({ props: { tab } })
  const sent = []
  client.sendToServer = msg => sent.push(msg)
  t.after(() => client.destroy())
  return { client, sent, bookmark, tab }
}

for (const command of ['sz', 'tsz']) {
  describe(command, () => {
    test('reuses a writable bookmark directory across downloads without prompting', async t => {
      const { client, sent } = setup(t, clients[command], tmpdir())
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
      test('asks for a folder when the destination is ' + reason, async t => {
        const session = setup(t, clients[command], directory)
        change?.(session)
        const { client, sent } = session
        await client.onReceiveStart()
        assert.deepEqual(sent, [{ event: 'set-save-path', path: 'manual' }])
        assert.equal(picker.mock.callCount(), 1)
      })
    }

    test('an explicit one-shot destination takes precedence over the bookmark', async t => {
      const { client, sent } = setup(t, clients[command], tmpdir())
      client.setMcpSelection({ saveFolder: 'approved' })
      await client.onReceiveStart()
      assert.deepEqual(sent, [{ event: 'set-save-path', path: 'approved' }])
      assert.equal(picker.mock.callCount(), 0)
    })

    test('cancelling the fallback picker ends the receive session', async t => {
      const { client, sent } = setup(t, clients[command], __filename)
      picker = async () => undefined
      await client.onReceiveStart()
      assert.deepEqual(sent, [{ event: 'cancel' }])
      assert.equal(client.isActive, false)
    })
  })
}

test('trz still prompts for the upload source with a saved download folder', async t => {
  const { client, sent } = setup(t, clients.tsz, tmpdir())
  await client.onSendStart()
  assert.ok(picker.mock.calls[0].arguments[0].properties.includes('openFile'))
  assert.deepEqual(sent, [{ event: 'send-files', files: [{ filePath: 'manual', path: 'manual' }] }])
})
