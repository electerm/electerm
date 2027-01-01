const { test } = require('node:test')
const assert = require('node:assert/strict')

test('bookmark defaults fill missing values only and preserve the legacy form API', async () => {
  const { fixBookmarkData, validateBookmarkData } = await import('../../client/models/bookmark.ts')
  const legacy = await import('../../client/components/bookmark-form/fix-bookmark-default.ts')
  assert.equal(legacy.default.fixBookmarkData, fixBookmarkData)
  const input = {
    host: 'target',
    port: null,
    envLang: '',
    enableSsh: false,
    privateKeyPath: '/key',
    connectionHoppings: [{ host: 'jump' }]
  }
  const ssh = fixBookmarkData(input)
  assert.equal(input.type, undefined)
  assert.equal(ssh.type, 'ssh')
  assert.equal(ssh.port, 22)
  assert.equal(ssh.enableSsh, false)
  assert.equal(ssh.envLang, '')
  assert.equal(ssh.authType, 'privateKey')
  assert.equal(ssh.hasHopping, true)
  assert.equal(fixBookmarkData({ type: 'vnc', qualityLevel: 0 }).qualityLevel, 0)
  assert.equal(fixBookmarkData({ type: 'serial' }).baudRate, 9600)
  const custom = { type: 'custom', host: 'host' }
  assert.equal(fixBookmarkData(custom), custom)
  assert.deepEqual(validateBookmarkData({ type: 'serial' }), { valid: false, errors: ['Missing required field: path'] })
  assert.deepEqual(legacy.getMissingRequiredFields({ type: 'web' }), ['url'])
  assert.deepEqual(validateBookmarkData({ type: 'local' }), { valid: true, errors: [] })
})

test('live tabs preserve bookmark IDs and options without normalizing stored input', async () => {
  const { tabFromBookmark, reopenTab } = await import('../../client/models/tab.ts')
  const bookmark = {
    id: 7,
    host: 'target',
    title: 'saved',
    status: 'error',
    pane: 'sftp',
    sshSftpSplitView: true,
    quickCommands: [{ cmd: 'ls' }]
  }
  const tab = tabFromBookmark(bookmark, 'live', { batch: 0, sshSftpSplitView: false })
  assert.deepEqual(tab, {
    ...bookmark,
    id: 'live',
    srcId: 7,
    from: 'bookmarks',
    status: 'processing',
    pane: 'terminal',
    batch: 0,
    sshSftpSplitView: false
  })
  tab.quickCommands[0].cmd = 'pwd'
  assert.equal(bookmark.quickCommands[0].cmd, 'ls')
  const draft = tabFromBookmark({ id: 'new-bookmark-1' }, 'draft', { saved: false, batch: 1 })
  assert.equal(draft.srcId, 'new-bookmark-1')
  assert.equal(draft.from, undefined)

  const running = {
    ...tab,
    _reloadState: { cwd: 'old' },
    keepaliveEnabled: true,
    oscTitle: 'running',
    sshTunnelResults: [],
    isPinned: true
  }
  const replacement = reopenTab(running, { id: 'next', tabCount: 9 }, { cwd: '/new' })
  assert.deepEqual(replacement, { ...tab, id: 'next', tabCount: 9, isPinned: true, _reloadState: { cwd: '/new' } })
  assert.equal(replacement.quickCommands, running.quickCommands)
  assert.equal(running.keepaliveEnabled, true)
  assert.ok(!('_reloadState' in reopenTab(running, { id: 'duplicate' })))
})

test('MCP validates and filters its input before a new tab receives defaults and identity', async t => {
  const { default: mcp } = await import('../../client/store/mcp-connections.ts')
  const tabs = []
  global.window = { store: { addTab: tab => tabs.push(tab) } }
  t.after(() => { delete global.window })
  assert.throws(() => mcp.mcpOpenTab({ type: 'web' }), /Missing required field: url/)
  mcp.mcpOpenTab({
    host: 'example',
    id: 'fake',
    batch: 5,
    from: 'bookmarks',
    srcId: 'saved',
    status: 'success',
    pane: 'sftp',
    runScripts: ['bad'],
    keepaliveEnabled: true
  })
  assert.equal(tabs.length, 1)
  const [tab] = tabs
  assert.ok(tab.id && tab.id !== 'fake')
  assert.equal(tab.port, 22)
  assert.equal(tab.from, 'mcp')
  assert.equal(tab.pane, 'terminal')
  assert.equal(tab.status, 'processing')
  for (const key of ['srcId', 'batch', 'runScripts', 'keepaliveEnabled']) assert.ok(!(key in tab))
})

test('MCP preserves generated bookmark IDs and redacts SSH identity edits on read', async t => {
  const { default: mcp } = await import('../../client/store/mcp-connections.ts')
  const store = {
    bookmarks: [],
    bookmarkGroups: ['pending'],
    addItem: (row, table) => store[table].push(row),
    editItem: (id, patch, table) => Object.assign(store[table].find(row => row.id === id), patch)
  }
  global.window = { store }
  t.after(() => { delete global.window })
  await assert.rejects(mcp.mcpAddBookmark({ type: 'serial' }), /Missing required field: path/)
  const { id } = await mcp.mcpAddBookmark({
    id: 'fake', host: 'example', privateKeyPath: '/original', proxyCommand: 'bad', batch: 2
  })
  const [saved] = store.bookmarks
  assert.ok(id && id !== 'fake')
  assert.equal(saved.id, id)
  assert.equal(saved.authType, 'privateKey')
  mcp.mcpEditBookmark({ id, updates: { id: 'replacement', identityFiles: ['/next'], runScripts: ['bad'], from: 'fake' } })
  assert.equal(saved.id, id)
  assert.equal(saved.privateKeyPath, '')
  assert.deepEqual(saved.identityFiles, ['/next'])
  for (const key of ['proxyCommand', 'batch', 'runScripts', 'from']) assert.ok(!(key in saved))
  assert.equal(mcp.mcpGetBookmark({ id }).identityFiles, undefined)
  assert.equal(mcp.mcpListBookmarks()[0].identityFiles, undefined)
  store.bookmarkGroups.push({ id: 7, title: 'Servers', bookmarkIds: [id] })
  const result = mcp.mcpExportBookmarks({ group: 'Servers' })
  assert.deepEqual(store.bookmarkExport.ids, [id])
  assert.deepEqual(result.byType, { ssh: 1 })
  assert.equal(result.ids, undefined)
})

test('a connection resolves the current SSH profile on every attempt and isolates jump hosts', async () => {
  const { resolveConnection } = await import('../../client/models/connection.ts')
  const tab = {
    id: 'live',
    type: 'ssh',
    host: 'target',
    profile: 'login',
    authType: 'profiles',
    privateKey: 'old',
    connectionHoppings: [{ host: 'jump', profile: 'jump-login', password: 'stale' }]
  }
  const profiles = [{ id: 'login', password: 'one' }, { id: 'jump-login', username: 'user', password: 'two' }]
  const first = resolveConnection(tab, profiles)
  assert.equal(first.password, 'one')
  assert.equal(first.privateKey, undefined)
  assert.equal(first.connectionHoppings[0].password, 'two')
  assert.equal(tab.connectionHoppings[0].password, 'stale')
  assert.equal(tab.password, undefined)
  profiles[0].password = 'changed'
  assert.equal(resolveConnection(tab, profiles).password, 'changed')
  assert.equal(resolveConnection(tab, []).privateKey, undefined)
  assert.equal(tab.privateKey, 'old')
})

test('protocol profiles keep zero and false, inherit blanks and leave native RDP to the bookmark', async () => {
  const { applyProfile } = await import('../../client/models/profile.ts')
  const profiles = [{
    id: 'p',
    name: 'shared',
    password: 'ssh',
    rdp: { username: '', password: 'rdp', nativeRdp: false },
    vnc: { viewOnly: false, qualityLevel: 0 }
  }]
  const rdp = { profile: 'p', type: 'rdp', username: 'user', nativeRdp: true }
  assert.deepEqual(applyProfile(rdp, profiles), { ...rdp, password: 'rdp' })
  const vnc = { profile: 'p', type: 'vnc', viewOnly: true }
  assert.deepEqual(applyProfile(vnc, profiles), { ...vnc, viewOnly: false, qualityLevel: 0 })
  assert.equal(profiles[0].rdp.nativeRdp, false)
})

test('terminal and graphics sessions retain their own transport, timeout and shell precedence', async () => {
  const { terminalSessionOptions, graphicsSessionOptions } = await import('../../client/models/session.ts')
  const config = {
    execWindows: 'cmd',
    execWindowsArgs: ['/k'],
    terminalType: 'xterm',
    sshReadyTimeout: 500,
    enableGlobalProxy: true,
    proxy: 'global',
    keepaliveInterval: 40
  }
  const params = { execKey: 'execWindows', cols: 120, rows: 32, extra: { shareFrom: 'ignored', tabId: 'ignored' } }
  const local = terminalSessionOptions({ id: '1', execWindows: 'pwsh' }, config, params)
  assert.equal(local.localShell, 'pwsh')
  assert.deepEqual(local.options.execWindowsArgs, [])
  assert.equal(local.options.type, 'local')
  assert.deepEqual(terminalSessionOptions({}, config, params).options.execWindowsArgs, ['/k'])
  const tab = {
    id: '2',
    type: 'ssh',
    host: 'target',
    readyTimeout: 0,
    proxy: 'own',
    runScripts: [{}],
    _reloadState: { screen: 'restore' },
    keepaliveInterval: 60
  }
  const { options, localShell } = terminalSessionOptions(tab, config, params)
  assert.equal(localShell, '')
  for (const key of ['_reloadState', 'runScripts', 'shareFrom', 'execWindows']) assert.ok(!(key in options))
  assert.equal(options.type, 'remote')
  assert.equal(options.termType, 'ssh')
  assert.equal(options.tabId, '2')
  assert.equal(options.proxy, 'own')
  assert.equal(options.readyTimeout, 500)
  assert.equal(options.keepaliveInterval, 60)
  assert.equal(tab._reloadState.screen, 'restore')
  const graphics = graphicsSessionOptions({ id: '3', type: 'vnc', readyTimeout: 0 }, config, 'view')
  assert.deepEqual(graphics, {
    id: '3',
    type: 'vnc',
    termType: 'vnc',
    term: 'xterm',
    tabId: 'view',
    uid: '3',
    srcTabId: '3',
    readyTimeout: 0,
    proxy: 'global'
  })
})

test('transfer dependencies, conflict references and history use the same queue item', async () => {
  const { transferTabs, transferRefId, transferHistoryEntry } = await import('../../client/models/transfer.ts')
  const item = {
    id: 'job',
    transferBatch: 'batch',
    tabId: 'source',
    localTabId: 'local',
    targetTabId: 'target',
    fromFile: { size: 7 },
    next: { id: 'next' }
  }
  assert.deepEqual(transferTabs(item), ['source', 'local', 'target'])
  assert.equal(transferRefId(item), 'tr-batch-job')
  const success = transferHistoryEntry(item, 12, { startTime: 1, size: 7, speed: 'ok' })
  assert.equal(success.next, null)
  assert.equal(success.finishTime, 12)
  const failed = transferHistoryEntry(item, 15, { error: 'failed' })
  assert.deepEqual(failed, { ...item, finishTime: 15, error: 'failed' })
  item.fromFile.size = 42
  assert.equal(success.fromFile.size, 7)
  assert.equal(failed.fromFile.size, 7)
})

test('draft tabs replace stale identity without keeping runtime state on reopen', async () => {
  const { tabFromBookmark, reopenTab } = await import('../../client/models/tab.ts')
  const source = { title: 'draft', srcId: 'old', provider: { region: '1' }, pane: 'sftp', batch: 4 }
  const draft = tabFromBookmark(source, 'draft-tab', { batch: 0, saved: false })
  assert.equal(draft.srcId, undefined)
  assert.equal(draft.from, undefined)
  assert.equal(draft.batch, 0)
  assert.equal(draft.pane, 'terminal')
  assert.notEqual(draft.provider, source.provider)
  const next = reopenTab(draft, { id: 4, oscTitle: 'expired', _reloadState: { cwd: 'old' } }, false)
  assert.equal(next.id, 4)
  assert.equal(next.provider, draft.provider)
  assert.equal('_reloadState' in next, false)
  assert.equal('oscTitle' in next, false)
})

test('transfer history keeps a failed job pending and detaches its nested data', async () => {
  const { transferHistoryEntry, transferRefId, transferTabs } = await import('../../client/models/transfer.ts')
  const job = { id: 1, transferBatch: 0, tabId: '1', localTabId: null, targetTabId: 1, next: { id: 'copy' } }
  assert.deepEqual(transferTabs(job), ['1', 1])
  assert.equal(transferRefId(job), 'tr-0-1')
  const failure = transferHistoryEntry(job, 100, { error: 'cancelled' })
  assert.notEqual(job.next, failure.next)
  assert.equal(failure.next.id, 'copy')
  assert.equal(failure.finishTime, 100)
  assert.equal(job.finishTime, undefined)
})

test('an error takes precedence over transfer statistics', async () => {
  const { transferHistoryEntry } = await import('../../client/models/transfer.ts')
  const job = { id: 'retry', next: { id: 'pending' } }
  const result = { startTime: 1, size: 0, speed: 'none', error: 'failed' }
  const history = transferHistoryEntry(job, 14, result)
  assert.deepEqual(history, { ...job, error: 'failed', finishTime: 14 })
})
