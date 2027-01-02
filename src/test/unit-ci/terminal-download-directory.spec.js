process.env.NODE_ENV = 'development'

const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { fsExport } = require('../../app/lib/fs')

const clients = {}
before(async () => {
  global.window = {
    pre: { isWin: process.platform === 'win32', resolve: path.resolve },
    translate: key => key,
    localStorage: { getItem: () => '', setItem: () => {} }
  }
  // Skip upload-only file helpers.
  const stubs = {
    '../sftp/file-read.ts': 'export const getLocalFileInfo = () => {}'
  }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (stubs[name]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
      return next(name, context)
    }
  })
  try {
    clients.sz = (await import('../../client/components/terminal/zmodem-client.ts')).ZmodemClient
    clients.xmodem = (await import('../../client/components/terminal/xmodem-client.ts')).XmodemClient
    clients.tsz = (await import('../../client/components/terminal/trzsz-client.ts')).TrzszClient
  } finally {
    hook.deregister()
  }
})

for (const [key, action] of [['sz', 'zmodem-event'], ['tsz', 'trzsz-event'], ['xmodem', 'xmodem-event']]) {
  test(key + ' routes only its own progress and completes before the next throttled update', t => {
    const output = []
    const socket = new EventTarget()
    const client = new clients[key]({ term: { cols: 80, write: data => output.push(data), focus () {} } })
    client.init(socket)
    t.after(() => {
      client.writeProgress.cancel()
      client.destroy()
    })
    client.isActive = true
    const receive = msg => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ action, ...msg }) }))
    const name = 'demo.txt'
    const size = key === 'xmodem' ? null : 16
    receive({ action: 'other', event: 'file-start', name, size })
    assert.equal(client.currentTransfer, null)
    receive({ event: 'file-start', name, size })
    receive({ event: 'progress', name, size, transferred: 12, speed: 5, type: 'download' })
    assert.equal(client.currentTransfer.transferred, 12)
    receive({ event: 'file-complete', name, path: '/saved/demo.txt' })
    assert.equal(client.currentTransfer, null)
    assert.match(output.join(''), /100%.*\[DONE\]/)
    receive({ event: 'session-end' })
    assert.equal(client.isActive, false)
  })
}

function setup (t, Client, directory, tab = {}) {
  window.store = { config: { terminalDownloadDirectory: directory } }
  window.fs = { ...fsExport }
  window.api = { openDialog: t.mock.fn(async () => ['manual']) }
  const client = new Client({ props: { tab } })
  const sent = []
  client.sendToServer = msg => sent.push(msg)
  t.after(() => client.destroy())
  return { client, sent }
}

for (const command of ['sz', 'tsz']) {
  describe(command, () => {
    test('reuses the global folder across downloads without a bookmark', async t => {
      const { client, sent } = setup(t, clients[command], tmpdir())
      await client.onReceiveStart()
      client.onSessionEnd()
      await client.onReceiveStart()
      assert.deepEqual(sent, Array(2).fill({ event: 'set-save-path', path: tmpdir() }))
      assert.equal(window.api.openDialog.mock.callCount(), 0)
    })

    test('an open bookmark follows global changes and cannot override them', async t => {
      const tab = { id: 'one', from: 'bookmarks', srcId: 'saved', zmodemDownloadDirectory: tmpdir() }
      const { client, sent } = setup(t, clients[command], '', tab)
      window.store.bookmarks = [{ ...tab, id: tab.srcId }]
      for (const directory of ['', tmpdir(), '']) {
        window.store.config.terminalDownloadDirectory = directory
        await client.onReceiveStart()
        client.onSessionEnd()
      }
      assert.deepEqual(sent.map(msg => msg.path), ['manual', tmpdir(), 'manual'])
      assert.equal(window.api.openDialog.mock.callCount(), 2)
    })

    for (const [reason, directory, change] of [
      ['unset', ''],
      ['relative', '.'],
      ['missing', path.join(tmpdir(), 'missing-directory')],
      ['a file', __filename],
      ['readable but denies file creation', tmpdir(), () => {
        window.fs.openCustom = async () => { throw new Error('EPERM') }
      }]
    ]) {
      test('asks for a folder when the destination is ' + reason, async t => {
        const { client, sent } = setup(t, clients[command], directory)
        change?.()
        await client.onReceiveStart()
        assert.deepEqual(sent, [{ event: 'set-save-path', path: 'manual' }])
        assert.equal(window.api.openDialog.mock.callCount(), 1)
      })
    }

    test('an explicit one-shot destination takes precedence over the global folder', async t => {
      const { client, sent } = setup(t, clients[command], tmpdir())
      client.setMcpSelection({ saveFolder: 'approved' })
      await client.onReceiveStart()
      assert.deepEqual(sent, [{ event: 'set-save-path', path: 'approved' }])
      assert.equal(window.api.openDialog.mock.callCount(), 0)
    })

    test('an explicit MCP download forwards the approved file names', async t => {
      const { client, sent } = setup(t, clients[command], tmpdir())
      client.setMcpSelection({ saveFolder: 'approved', allowedNames: ['report.txt'] })
      client.handleServerEvent({ event: 'receive-start', receiveId: 'current' })
      await t.waitFor(() => assert.equal(sent.length, 1))
      assert.deepEqual(sent, [{ event: 'set-save-path', receiveId: 'current', path: 'approved', allowedNames: ['report.txt'] }])
      assert.equal(window.api.openDialog.mock.callCount(), 0)
    })

    for (const [result, directory] of [['success', tmpdir()], ['failure', __filename]]) {
      test(`ignores a cancelled folder check's late ${result} during the next transfer`, async t => {
        const { client, sent } = setup(t, clients[command], directory)
        const pending = client.onReceiveStart()
        client.cancel()
        client.setMcpSelection({ saveFolder: 'approved' })
        await client.onReceiveStart()
        await pending
        assert.deepEqual(sent, [{ event: 'cancel' }, { event: 'set-save-path', path: 'approved' }])
        assert.equal(window.api.openDialog.mock.callCount(), 0)
      })
    }

    test('cancelling the fallback picker ends the receive session', async t => {
      const { client, sent } = setup(t, clients[command], __filename)
      window.api.openDialog = async () => undefined
      await client.onReceiveStart()
      assert.deepEqual(sent, [{ event: 'cancel' }])
      assert.equal(client.isActive, false)
    })
  })
}

test('Windows accepts a UNC download folder entered with forward slashes', { skip: process.platform !== 'win32' }, async t => {
  const { client, sent } = setup(t, clients.tsz, '//fileserver/share/incoming')
  const directory = '\\\\fileserver\\share\\incoming'
  // Exercise path handling without contacting a network share.
  window.fs.openCustom = t.mock.fn(async () => 42)
  window.fs.closeCustom = async () => {}
  window.fs.unlink = async () => {}
  await client.onReceiveStart()
  assert.deepEqual(sent, [{ event: 'set-save-path', path: directory }])
  assert.equal(path.dirname(window.fs.openCustom.mock.calls[0].arguments[0]), directory)
  assert.equal(window.api.openDialog.mock.callCount(), 0)
})

test('trz still prompts for the upload source with a saved download folder', async t => {
  const { client, sent } = setup(t, clients.tsz, tmpdir())
  await client.onSendStart()
  assert.ok(window.api.openDialog.mock.calls[0].arguments[0].properties.includes('openFile'))
  assert.deepEqual(sent, [{ event: 'send-files', files: [{ filePath: 'manual', path: 'manual' }] }])
})
