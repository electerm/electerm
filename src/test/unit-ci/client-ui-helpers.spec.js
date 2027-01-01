const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

// Exercise the compiled client with local host fixtures. Use the real
// credential selection helpers without initializing a widget or native vault.
async function load (name, window, stubs = {}) {
  const input = require.resolve(`../../client/common/${name}.tsx`)
  const { output } = await build({
    input,
    external: id => id !== input && !id.endsWith('/credential-provider-utils.ts'),
    write: false,
    output: { format: 'cjs' }
  })
  const module = { exports: {} }
  runInNewContext(output[0].code, {
    module,
    exports: module.exports,
    Blob,
    window,
    require: id => id === 'react/jsx-runtime' ? require(id) : stubs[id] || {}
  })
  return module.exports
}

test('downloads distinguish a native JSON save, a missing writer and a successful folder write', async () => {
  const messages = []
  const host = {
    translate: key => key,
    et: {
      isWebApp: true,
      saveTextNative: assert.fail,
      async saveBlobNative (name, blob) {
        assert.equal(name, 'test.json')
        assert.equal(blob.type, 'application/json')
        assert.equal(await blob.text(), '{}')
        return '/sandbox/Documents/test.json'
      }
    },
    require: () => require('node:path').posix,
    store: { onError: assert.fail },
    fs: {}
  }
  const download = await load('download', host, {
    '../components/common/notification': { notification: { success: m => messages.push(m) } },
    './choose-save-folder': { chooseSaveDirectory: async () => '/tmp' }
  })
  assert.equal(await download('test.json', '{}'), true)
  assert.equal(messages[0].description, 'Documents/test.json')
  host.et = {}
  assert.equal(await download('test.txt', 'text'), false)
  assert.equal(messages.length, 1)
  host.fs.writeFile = async (path, content) => path === '/tmp/test.txt' && content === 'text'
  assert.equal(await download('test.txt', 'text'), true)
  assert.equal(messages.length, 2)
})

test('a provider only supplies string credentials and remembers them for the same tab and host', async () => {
  const provider = { id: 'vault', state: 'ok', info: { credentialProvider: { get: 'read' } } }
  let calls = 0
  const host = {
    store: { listWidgets: async () => [provider] },
    pre: {
      async runGlobalAsync (method, id, name, target) {
        assert.equal(method, 'callWidgetFunc')
        assert.equal(id, 'vault')
        assert.equal(name, 'read')
        assert.equal(Object.hasOwn(target, 'password'), false)
        calls++
        return { pick: { login: 'ops', password: target.host === 'one' ? 'fixture' : 42 } }
      }
    }
  }
  const { credentialsFromProvider } = await load('credential-provider', host)
  const tab = { id: 'tab', type: 'ssh', usePasswordManager: true, host: 'one' }
  const credentials = await credentialsFromProvider(tab)
  assert.equal(credentials.username, 'ops')
  assert.equal(credentials.password, 'fixture')
  assert.equal((await credentialsFromProvider(tab)).password, 'fixture')
  assert.equal(calls, 1)
  assert.equal(await credentialsFromProvider({ ...tab, host: 'two' }), null)
  assert.equal(calls, 2)
})

test('terms run immediately when absent and only once confirmed when supplied', async () => {
  let modal
  const saved = new Map()
  const { requireTermOfUse, pendingTermOfUse } = await load('term-of-use', {
    translate: key => key,
    et: { AITermOfUse: '  Example terms  ' }
  }, {
    '../components/common/modal': { confirm (opts) { modal = opts } },
    './constants': { aiTermOfUseConfirmedLsKey: 'ai', syncTermOfUseConfirmedLsKey: 'sync' },
    './safe-local-storage': { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) }
  })
  assert.equal(requireTermOfUse('sync', () => 'ready'), 'ready')
  assert.equal(pendingTermOfUse('ai'), 'Example terms')
  let calls = 0
  requireTermOfUse('ai', () => { calls++ })
  assert.equal(calls, 0)
  modal.onOk()
  assert.equal(calls, 1)
  assert.equal(pendingTermOfUse('ai'), '')
  assert.equal(requireTermOfUse('ai', () => 'accepted'), 'accepted')
})

test('message icon lookup falls back for unknown and inherited names', async () => {
  const { messageIcons, getMessageIcon } = await load('icon-helpers', {})
  assert.equal(getMessageIcon('error'), messageIcons.error)
  assert.equal(getMessageIcon('constructor'), messageIcons.info)
  assert.equal(getMessageIcon('unknown'), messageIcons.info)
})
