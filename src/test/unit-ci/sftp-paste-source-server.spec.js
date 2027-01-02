process.env.NODE_ENV = 'development'

const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

const { expandProxyCommand } = require('../../app/server/ssh-proxy-command')
const { firstHopOptions } = require('../../app/server/session-ssh/hops')
const { sshRoute, sftpFileRoute, ftpAccount } = require('../../app/server/file-route')

let code
before(async () => {
  const input = require.resolve('../../client/components/sftp/file-item.tsx')
  // keep the real helpers that choose the connection and the paths
  const real = /file-route|file-transfers|constants.transfer|build-const|file-read|resolve|sanitize-filename|safe-join|drop-route|drop-target-path/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
})

const one = { host: 'one', port: 22, username: 'u' }
const two = { host: 'two', port: 22, username: 'u' }

// The worker already has the effective proxy and normalized hop order.
// A prompt can supply a login which isn't in the bookmark.
function connect (tab) {
  const id = 'channel-' + tab.id
  if (tab.type === 'ftp') return { id, account: ftpAccount(tab) }
  const initOptions = firstHopOptions(tab)
  const clients = [initOptions, ...(initOptions.connectionHoppings || [])].map(endpoint => ({
    config: { username: endpoint.username, encode: endpoint.encode || tab.encode }
  }))
  const conn = clients.pop()
  if ('account' in tab) conn.config.username = tab.account
  const proxyCommandArgs = tab.proxyCommand && expandProxyCommand(tab.proxyCommand, {
    host: tab.host, port: tab.port || 22, username: conn.config.username
  })
  const route = sshRoute({ initOptions, conns: clients, conn, proxyCommandArgs })
  const fileRoute = sftpFileRoute(route, tab.fallback ? tab.encode : conn.config.encode, tab.fallback)
  return { id, account: { username: conn.config.username, fileRoute } }
}

// One window: the real panel component, one clipboard, and a record of what
// would be done on which tab. "account" is the login SFTP reports.
function createWindow (settings) {
  const tabs = Object.entries(settings).map(([id, tab]) => ({ id, ...tab }))
  const jobs = []
  const between = []
  const warnings = []
  const clipboard = { text: '' }
  const store = { tabs }
  const channels = new Map(tabs.map(tab => [tab.id, connect(tab)]))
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
    '../common/ref': {
      refsStatic: { get: () => ({ onRemote2RemoteDrop: args => between.push(args) }) },
      getSftpRef: id => ({ sftp: channels.get(id) })
    },
    '../common/message': { warning: text => warnings.push(text) },
    './transfer-common': { createTransferProps: props => ({ tabId: props.tab.id }) }
  }
  runInNewContext(code, { module, TextEncoder, window: { pre: { sep: '/' }, store }, require: name => stubs[name] || {} })
  const Row = module.exports

  // an empty row of the pane, where keyboard and menu paste end up
  function pane (tabId, type, dir) {
    const tab = tabs.find(tab => tab.id === tabId)
    return new Row({
      file: { type },
      tab,
      sftp: channels.get(tabId),
      localPath: dir,
      remotePath: dir,
      selectedFiles: new Set(),
      fileOperation: store.fileOperation,
      addTransferList: list => jobs.push(...list)
    })
  }

  const entry = (type, p) => {
    const at = p.lastIndexOf('/')
    return { type, path: p.slice(0, at), name: p.slice(at + 1) }
  }

  function copyFrom (tabId, type, paths, isCut) {
    pane(tabId, type, '/srv').onCopy(paths.map(p => entry(type, p)), isCut)
  }

  // the "Copy file path" menu item
  function copyPath (tabId, type, path) {
    pane(tabId, type, '/srv').onCopyPath([entry(type, path)])
  }

  async function paste (tabId, type, dir) {
    jobs.length = between.length = warnings.length = 0
    await pane(tabId, type, dir).onPaste()
    return jobs.map(j => [j.operation, j.tabId, j.fromPath, j.toPath])
  }

  return { tabs, channels, clipboard, copyFrom, copyPath, paste, between, warnings, jobs }
}

test('a path copied after a cut is not moved', async () => {
  const win = createWindow({ a: one })
  const report = '/home/me/report.txt'
  // "Copy file path" on another file, and on the cut file itself
  for (const path of ['/home/me/keys.txt', report]) {
    win.copyFrom('a', 'local', [report], true)
    win.copyPath('a', 'local', path)
    assert.deepEqual(await win.paste('a', 'local', '/tmp'), [['cp', 'a', path, '/tmp/' + path.split('/').pop()]])
  }
})

test('a cut does not apply to text copied elsewhere', async () => {
  const win = createWindow({ a: one })
  // a path from the terminal or an editor, a file copied in another window
  for (const [type, text] of [['local', '/home/me/keys.txt'], ['remote', 'remote:/etc/hosts']]) {
    win.copyFrom('a', type, ['/srv/x'], true)
    win.clipboard.text = text
    const path = text.replace('remote:', '')
    assert.deepEqual(await win.paste('a', type, '/tmp'), [['cp', 'a', path, '/tmp/' + path.split('/').pop()]])
  }
  win.copyFrom('a', 'local', ['/srv/x', '/srv/y'], true)
  assert.deepEqual(await win.paste('a', 'local', '/tmp'), [['mv', 'a', '/srv/x', '/tmp/x'], ['mv', 'a', '/srv/y', '/tmp/y']])
})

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
  assert.equal(win.between[0].sourceRoute, win.channels.get('a').account.fileRoute)
  assert.equal(win.between[0].targetRoute, win.channels.get('b').account.fileRoute)
})

test('a download pasted on another server comes from the server it was copied on', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/etc/app.conf'])
  assert.deepEqual(await win.paste('b', 'local', '/home/me'), [['cp', 'a', '/etc/app.conf', '/home/me/app.conf']])
  assert.equal(win.jobs[0].host, 'one')
  assert.equal(win.jobs[0].fileRoute, win.channels.get('a').account.fileRoute)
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

test('legacy bookmarks keep the gateway login even when the destination login matches', async () => {
  const connectionHoppings = [{ host: 'internal', username: 'target' }]
  const a = { host: 'gate', username: 'alice', connectionHoppings }
  const win = createWindow({ a, b: { ...a, username: 'bob' } })
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
  assert.equal(win.between[0].fromFiles[0].tabId, 'a')
  assert.deepEqual(await win.paste('b', 'local', '/tmp'), [['mv', 'a', '/srv/x', '/tmp/x']])
})

test('a new connection in the original tab cannot take over the copied paths', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  win.channels.set('a', connect({ ...one, id: 'a', proxy: 'http://gateway' }))
  for (const target of ['a', 'b']) {
    for (const type of ['remote', 'local']) {
      assert.deepEqual(await win.paste(target, type, '/tmp'), [])
      assert.equal(win.between.length, 0)
      assert.equal(win.warnings.length, 1)
    }
  }
})

test('a retained but disconnected file channel cannot start a paste', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  win.channels.get('a').ws = { connected: false }
  for (const type of ['remote', 'local']) {
    assert.deepEqual(await win.paste('b', type, '/tmp'), [])
    assert.equal(win.warnings.length, 1)
    assert.equal(win.between.length, 0)
  }
  win.channels.get('a').ws.connected = true
  win.channels.get('b').ws = { connected: false }
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
  assert.equal(win.warnings.length, 1)
  assert.equal(win.between.length, 0)
})

test('a blank FTP login uses the same default as the transport', async () => {
  const ftp = { type: 'ftp', host: 'one', user: '' }
  const proxy = 'http://proxy:8080'
  assert.equal(ftpAccount(ftp).username, '')
  assert.notEqual(ftpAccount(ftp).fileRoute, ftpAccount({ ...ftp, user: 'anonymous' }).fileRoute)
  const win = createWindow({ a: { ...ftp, proxy }, b: { ...ftp, proxy, user: 'anonymous' } })
  assert.equal(win.channels.get('a').account.username, 'anonymous')
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  win.tabs.shift()
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [['mv', 'b', '/srv/x', '/tmp/x']])
  assert.equal(win.jobs[0].fileRoute, win.channels.get('b').account.fileRoute)
})

test('the same path can refer to different files under different encodings', async () => {
  for (const tab of [one, { ...one, fallback: true }, { type: 'ftp', host: 'one', user: 'u' }]) {
    const win = createWindow({ a: tab, b: { ...tab, encode: 'windows-1252' }, c: { ...tab, encode: 'utf-8' } })
    win.copyFrom('a', 'remote', ['/srv/café'], true)
    assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
    assert.equal(win.between[0].fromFiles[0].tabId, 'a')
    assert.deepEqual(await win.paste('b', 'local', '/tmp'), [['mv', 'a', '/srv/café', '/tmp/café']])
    assert.deepEqual(await win.paste('c', 'remote', '/tmp'), [['mv', 'c', '/srv/café', '/tmp/café']])
  }
})

test('equivalent encoding labels allow a direct move after closing the original tab', async () => {
  const ftp = { type: 'ftp', host: 'one', user: 'alice' }
  for (const [tab, from, to] of [
    [ftp, 'GBK', 'gbk'],
    [ftp, 'utf8', 'utf-8'],
    [one, 'shift-jis', 'shift_jis'],
    [one, 'windows-1252', 'cp1252']
  ]) {
    const win = createWindow({ a: { ...tab, encode: from }, b: { ...tab, encode: to } })
    win.copyFrom('a', 'remote', ['/srv/x'], true)
    win.tabs.shift()
    assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [['mv', 'b', '/srv/x', '/tmp/x']])
  }
  const account = { ...ftp, user: 'café' }
  const win = createWindow({ a: { ...account, encode: 'utf-8' }, b: { ...account, encode: 'utf8' } })
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
  assert.equal(win.between[0].fromFiles[0].tabId, 'a')
})

test('a remote entry containing a newline remains a single file', async () => {
  const win = createWindow({ a: one, b: two })
  win.copyFrom('a', 'remote', ['/srv/first\nsecond'])
  assert.equal(win.clipboard.text, 'remote:/srv/first\nsecond')
  assert.deepEqual(await win.paste('a', 'remote', '/tmp'), [['cp', 'a', '/srv/first\nsecond', '/tmp/first\nsecond']])
  assert.deepEqual(await win.paste('b', 'local', '/tmp'), [['cp', 'a', '/srv/first\nsecond', '/tmp/first_second']])
})

test('older workers only allow direct moves on the original file channel', async () => {
  const win = createWindow({ a: one, b: one })
  win.channels.set('a', { id: 'first' })
  win.channels.set('b', { id: 'second' })
  win.copyFrom('a', 'remote', ['/srv/x'], true)
  assert.deepEqual(await win.paste('a', 'remote', '/tmp'), [['mv', 'a', '/srv/x', '/tmp/x']])
  assert.deepEqual(await win.paste('b', 'remote', '/tmp'), [])
  assert.equal(win.between.length, 1)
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
    [{ ...one, proxy: 'http://proxy:8080' }, { ...one, proxy: 'http://proxy:8080/' }],
    [{ ...one, proxy: 'socks4://u:p@proxy:1080' }, { ...one, proxy: 'socks4a://u@proxy:1080' }],
    [{ ...one, proxy: 'socks://u:p@proxy:1080' }, { ...one, proxy: 'socks5://u:%70@proxy:1080' }],
    [{ ...one, proxyCommand: 'ssh -W %h:%p %r@gateway' }, { ...one, proxyCommand: 'ssh  -W one:22 u@gateway' }],
    [behind('gate'), behind('gate')],
    [through('10.0.0.5'), through('10.0.0.5')]
  ]) {
    assert.equal(await isDirect(from, to), true, JSON.stringify([from, to]))
  }
  for (const [from, to] of [
    [one, { ...one, port: 2222 }],
    [one, { ...one, fallback: true }],
    [one, { ...one, username: 'root' }],
    [{ ...one, username: '', account: 'ann' }, { ...one, username: '', account: 'bob' }],
    [{ ...one, username: '', account: undefined }, { ...one, username: '', account: undefined }],
    [one, behind('gate')],
    [behind('gate'), behind('other-gate')],
    [through('10.0.0.5'), through('10.0.0.6')],
    [behind('gate'), through('gate')],
    [{ ...one, proxy: 'http://a@proxy:8080' }, { ...one, proxy: 'http://b@proxy:8080' }],
    [{ ...one, proxy: 'socks5://u:p@proxy:1080' }, { ...one, proxy: 'socks5://u:q@proxy:1080' }],
    [one, { ...one, proxy: 'socks5://127.0.0.1:1080' }],
    [one, { ...one, proxyCommand: 'ssh -W %h:%p gate' }],
    [{ ...one, proxyCommand: 'ssh -W %h:%p gate' }, { ...one, proxyCommand: 'ssh -W %h:%p other' }],
    [one, { ...one, type: 'ftp', user: 'u' }]
  ]) {
    assert.equal(await isDirect(from, to), false, JSON.stringify([from, to]))
  }
})
