const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

let code
let sameServer
before(async () => {
  const input = require.resolve('../../client/components/sftp/file-item.tsx')
  // keep the real helpers that choose the connection and the paths
  const real = /file-transfers|constants.transfer|build-const|file-read|resolve|sanitize-filename|safe-join|drop-route|drop-target-path/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
  sameServer = await import('../../client/components/sftp/same-server.ts')
})

const one = { host: 'one', port: 22, username: 'u' }
const two = { host: 'two', port: 22, username: 'u' }

// One window: the real panel component, one clipboard, and a record of what
// would be done on which tab. "account" is the login SFTP reports.
function createWindow (settings) {
  const tabs = Object.entries(settings).map(([id, tab]) => ({ id, ...tab }))
  const jobs = []
  const between = []
  const warnings = []
  const clipboard = { text: '' }
  const store = { tabs, config: {}, applyProfile: tab => tab, applyProfileToTabs: tab => tab }
  const module = {}
  let uid = 0
  const stubs = {
    react: require('react'),
    '../../common/uid': () => ++uid,
    '../../common/uid.ts': () => ++uid,
    '../../common/clipboard': {
      readClipboard: () => clipboard.text,
      copy: text => { clipboard.text = text }
    },
    '../../common/constants': {
      typeMap: { local: 'local', remote: 'remote' },
      fileOperationsMap: { cp: 'cp', mv: 'mv' }
    },
    '../common/ref': { refsStatic: { get: () => ({ onRemote2RemoteDrop: args => between.push(args) }) } },
    '../common/message': { warning: text => warnings.push(text) },
    './transfer-common': { createTransferProps: props => ({ tabId: props.tab.id }) },
    './same-server.ts': sameServer
  }
  runInNewContext(code, { module, TextEncoder, window: { pre: { sep: '/' }, store }, require: name => stubs[name] || {} })
  const Row = module.exports

  // an empty row of the pane, where keyboard and menu paste end up
  function pane (tabId, type, dir) {
    const tab = tabs.find(tab => tab.id === tabId)
    const username = 'account' in tab ? tab.account : tab.username || tab.user
    return new Row({
      file: { type },
      tab,
      sftp: { account: username === undefined ? undefined : { username } },
      localPath: dir,
      remotePath: dir,
      selectedFiles: new Set(),
      fileOperation: store.fileOperation,
      addTransferList: list => jobs.push(...list)
    })
  }

  function copyFrom (tabId, type, paths, isCut) {
    const files = paths.map(p => {
      const at = p.lastIndexOf('/')
      return { type, path: p.slice(0, at), name: p.slice(at + 1) }
    })
    pane(tabId, type, '/srv').onCopy(files, isCut)
  }

  async function paste (tabId, type, dir) {
    jobs.length = between.length = warnings.length = 0
    await pane(tabId, type, dir).onPaste()
    return jobs.map(j => [j.operation, j.tabId, j.fromPath, j.toPath])
  }

  return { tabs, clipboard, copyFrom, paste, between, warnings, jobs }
}

test('on the same server a paste is a copy or move there, whichever tab it is', async () => {
  const win = createWindow({ a: one, a2: one })
  win.copyFrom('a', 'remote', ['/srv/x'])
  assert.deepEqual(await win.paste('a', 'remote', '/tmp'), [['cp', 'a', '/srv/x', '/tmp/x']])
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  assert.deepEqual(await win.paste('a2', 'remote', '/tmp'), [['mv', 'a2', '/srv/x', '/tmp/x']])
  assert.deepEqual(await win.paste('a2', 'local', '/home/me'), [['mv', 'a2', '/srv/x', '/home/me/x']])
  // the source tab was closed, or reloaded under a new id
  win.tabs.shift()
  assert.deepEqual(await win.paste('a2', 'remote', '/tmp'), [['mv', 'a2', '/srv/x', '/tmp/x']])
})

test('files cut on one server are sent to another, not moved on it', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/etc/app.conf', '/etc/hosts'], true)
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
  const [{ fromFiles, targetPathBase, targetTab }] = win.between
  assert.deepEqual(fromFiles.map(f => [f.tabId, f.host, f.path, f.name]), [
    ['a', 'one', '/etc', 'app.conf'],
    ['a', 'one', '/etc', 'hosts']
  ])
  assert.equal(targetPathBase, '/tmp')
  assert.equal(targetTab.id, 'b')
})

test('a download pasted on another server comes from the server it was copied on', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/etc/app.conf'])
  assert.deepEqual(await win.paste('b', 'local', '/home/me'), [['cp', 'a', '/etc/app.conf', '/home/me/app.conf']])
  assert.equal(win.jobs[0].host, 'one')
  assert.equal(win.jobs[0].localTabId, 'b')
})

test('with the source tab closed, another server gets nothing', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/etc/app.conf'], true)
  win.tabs.shift()
  for (const type of ['remote', 'local']) {
    assert.deepEqual(await win.paste('b', type, '/tmp'), [])
    assert.equal(win.warnings.length, 1)
  }
})

test('text this window did not copy is pasted as before', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/etc/app.conf'])
  // copied in another window, say
  win.clipboard.text = 'remote:/etc/passwd'
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [['cp', 'b', '/etc/passwd', '/tmp/passwd']])
})

test('the route and the login tell two servers apart', async () => {
  const jump = host => [{ host, port: 22, username: 'u' }]
  // hasHopping: the hops are passed through before the tab's host, else after it
  const behind = host => ({ ...one, hasHopping: true, connectionHoppings: jump(host) })
  const through = host => ({ ...one, connectionHoppings: jump(host) })
  async function isDirect (from, to) {
    const win = createWindow({ a: from, b: to })
    win.copyFrom('a', 'remote', ['/srv/x'], true)
    return (await win.paste('b', 'remote', '/tmp')).length === 1
  }
  for (const [from, to] of [
    [one, { host: 'one', username: 'u', title: 'another bookmark' }],
    [{ ...one, username: '', account: 'typed' }, { ...one, username: 'typed' }],
    [{ type: 'ftp', host: 'one', user: 'u' }, { type: 'ftp', host: 'one', port: 21, user: 'u' }],
    [behind('gate'), behind('gate')],
    [through('10.0.0.5'), through('10.0.0.5')]
  ]) {
    assert.equal(await isDirect(from, to), true, JSON.stringify([from, to]))
  }
  for (const [from, to] of [
    [one, { ...one, port: 2222 }],
    [one, { ...one, username: 'root' }],
    [{ ...one, username: '', account: 'ann' }, { ...one, username: '', account: 'bob' }],
    [{ ...one, username: '', account: undefined }, { ...one, username: '', account: undefined }],
    [one, behind('gate')],
    [behind('gate'), behind('other-gate')],
    [through('10.0.0.5'), through('10.0.0.6')],
    [behind('gate'), through('gate')],
    [one, { ...one, proxy: 'socks5://127.0.0.1:1080' }],
    [one, { ...one, proxyCommand: 'ssh -W %h:%p gate' }],
    [one, { ...one, type: 'ftp', user: 'u' }]
  ]) {
    assert.equal(await isDirect(from, to), false, JSON.stringify([from, to]))
  }
})
