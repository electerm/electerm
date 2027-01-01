const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup () {
  let count = 0
  const pending = new WeakMap()
  const events = []
  const stopped = []
  const store = {
    config: {},
    layout: 'c2',
    hasNodePty: true,
    currentLayoutBatch: 0,
    tabs: [],
    history: [],
    focus () {},
    stopQuickCommand: id => stopped.push(id)
  }
  const window = { store, pre: { runGlobalAsync: assert.fail } }
  const actions = await load('tab', window, {
    'lodash-es': require('lodash-es'),
    'json-deep-copy': require('json-deep-copy'),
    '@electerm/manate': require('@electerm/manate'),
    '../common/constants': {
      ...require('../../client/common/constants/layout.ts'),
      ...require('../../client/common/constants/connection.ts')
    },
    '../common/new-terminal.ts': { __esModule: true, default: () => ({ autoTitle: true }), updateCount: () => ++count },
    '../common/id-with-stamp': () => 'tab-' + count,
    '../common/uid': () => 'history-' + count,
    '../common/widget-tab-events': { publishTabEvent: (name, tab) => events.push([name, tab.id]) },
    '../common/ssh-auth-fields.ts': require('../../client/common/ssh-auth-fields.ts'),
    '../common/dangerous-session-fields': require('../../client/common/dangerous-session-fields.ts').default,
    '../components/common/ref': { pendingTabMoves: pending },
    '../models/connection-history.ts': require('../../client/models/connection-history.ts'),
    '../models/tab-navigation.ts': require('../../client/models/tab-navigation.ts')
  })
  Object.assign(store, actions)
  return { store, window, pending, events, stopped }
}

test('adding a tab normalizes its batch, clears live flags and retains its identity', async () => {
  const { store, events } = await setup()
  const tab = { type: 'ssh', host: 'example', batch: '1', keepaliveEnabled: true, oscTitle: 'old', autoTitle: true }
  const id = store.addTab(tab)
  assert.equal(store.tabs[0], tab)
  assert.equal(tab.batch, 1)
  assert.equal(store.activeTabId1, id)
  assert.equal(tab.keepaliveEnabled, undefined)
  assert.equal(tab.oscTitle, undefined)
  assert.equal(tab.autoTitle, undefined)
  store.addTab(undefined, undefined, 9)
  assert.equal(store.tabs[1].autoTitle, true)
  assert.equal(store.tabs[1].batch, 1)
  store.updateTab(id, { status: 'success' })
  store.updateTab(id, { status: 'success' })
  assert.deepEqual(events, [['tabOpen', id], ['tabOpen', store.tabs[1].id], ['tabStatusChange', id]])
})

test('closing tabs keeps the newest in each pane and clears empty panes', async () => {
  const { store, stopped } = await setup()
  for (const [id, batch] of [['a', 0], ['b', 0], ['c', 1], ['d', 0]]) store.addTab({ id, batch }, 0)
  store.delTab('d')
  assert.equal(store.activeTabId, 'b')
  assert.equal(store.activeTabId1, 'c')
  store.removeTabs(tab => tab.batch === 0)
  assert.equal(store.activeTabId0, '')
  assert.equal(store.activeTabId, 'c')
  assert.equal(store.currentLayoutBatch, 1)
  store.removeTabs({ batch: 1 })
  assert.equal(store.activeTabId, '')
  assert.equal(store.activeTabId1, '')
  assert.deepEqual(stopped, ['d', 'a', 'b', 'c'])
})

test('shortcuts preserve other pane selections and closing a background tab restores focus', async t => {
  const { store } = await setup()
  store.focus = t.mock.fn()
  for (const [id, batch] of [['a', 0], ['b', 1], ['c', 0]]) store.addTab({ id, batch })
  store.clickBioTab(1)
  assert.equal(store.activeTabId, 'a')
  assert.equal(store.activeTabId0, 'a')
  assert.equal(store.activeTabId1, 'b')
  assert.equal(store.focus.mock.callCount(), 0)
  store.delTab('b')
  assert.equal(store.activeTabId, 'a')
  assert.equal(store.activeTabId1, '')
  assert.equal(store.currentLayoutBatch, 0)
  assert.equal(store.focus.mock.callCount(), 1)
})

test('a moved snapshot stays off the tab and out of history, even at a middle insertion', async () => {
  const { store, window, pending } = await setup()
  store.addTab({ id: 'first' })
  store.addTab({ id: 'last' })
  const tab = { id: 'live', type: 'ssh', host: 'host', keepaliveEnabled: true }
  const offer = { tab, ticket: 'ticket', snapshot: { screen: 'snapshot' } }
  assert.equal(await store.receiveTab(offer, 0, 'first', true), true)
  assert.equal(store.tabs[1].id, 'live')
  assert.equal(store.tabs[1].keepaliveEnabled, true)
  assert.equal(pending.get(store.tabs[1]).ticket, offer.ticket)
  assert.equal(pending.get(store.tabs[1]).snapshot, offer.snapshot)
  assert.equal(store.history.length, 0)
  assert.equal(JSON.stringify(store.tabs).includes('ticket'), false)
  const calls = []
  window.pre.runGlobalAsync = async (...args) => calls.push(args)
  assert.equal(await store.receiveTab(offer, 0), false)
  assert.deepEqual(calls, [['claimTab', 'ticket', false]])
})

test('history matches the original row index and excludes one-use session data', async () => {
  const { store } = await setup()
  store.history = [{ id: 'missing' }, { id: 'match', tab: { host: 'host' }, count: 2 }]
  store.addTab({ host: 'host' })
  assert.equal(store.history[0].id, 'match')
  assert.equal(store.history[0].count, 3)
  store.addTab({ type: 'ssh', host: 'secret', from: 'widget:example' })
  store.addTab({ type: 'electerm-remote', remoteRoom: 'one-use' })
  assert.equal(store.history.length, 2)
  store.ipcOpenTab({ type: 'local', title: 'safe', runScripts: ['ignored'] })
  assert.equal(store.tabs.at(-1).title, 'safe')
  assert.equal(Object.hasOwn(store.tabs.at(-1), 'runScripts'), false)
})

test('Quick Connect tabs with numeric record IDs can be dragged between panes', async t => {
  const { parseQuickConnect } = require('../../client/common/parse-quick-connect.ts')
  const { startTabDrag, dropTab } = await import('../../client/components/tabs/on-tab-drop.ts')
  const { store, window } = await setup()
  global.window = window
  t.after(() => { delete global.window })
  const options = parseQuickConnect('https://example.org?opts={"id":123}')
  assert.equal(options.id, 123)
  const id = store.addTab({ ...options, from: 'quickConnect' })
  assert.equal(typeof id, 'string')
  const data = new Map()
  const event = {
    dataTransfer: { setData: data.set.bind(data), getData: data.get.bind(data) },
    preventDefault () {}
  }
  startTabDrag(event, store.tabs[0])
  dropTab(event, 1)
  assert.equal(store.tabs[0].batch, 1)
  assert.equal(store.activeTabId1, id)
  assert.equal(store.addTab({ id: '123', from: 'widget:example' }), '123')
})

test('an IPC launch uses a string session ID even when options carry a numeric record ID', async () => {
  const { store } = await setup()
  const id = store.ipcOpenTab({ type: 'ssh', host: 'example.test', id: 42 })
  assert.equal(typeof id, 'string')
  assert.equal(store.tabs.at(-1).id, id)
  assert.equal(store.ipcOpenTab({ id: 'session', type: 'ssh', host: 'example.test' }), 'session')
})

test('a malformed IPC jump host cannot reach the connection or history', async () => {
  const { store } = await setup()
  const errors = []
  store.onError = err => errors.push(err.message)
  const invalid = ['jump', [null], [['jump']], [{ host: 1 }], [{ connectionHoppings: [{ password: 42 }] }]]
  for (const connectionHoppings of invalid) {
    assert.equal(store.ipcOpenTab({ type: 'ssh', host: 'target', connectionHoppings }), undefined)
  }
  assert.equal(store.tabs.length, 0)
  assert.equal(store.history.length, 0)
  assert.equal(errors.length, invalid.length)
  const connectionHoppings = [{ host: 'jump-one' }, { host: 'jump-two', port: '22' }]
  store.ipcOpenTab({ type: 'ssh', host: 'target', connectionHoppings })
  assert.deepEqual(store.tabs[0].connectionHoppings, connectionHoppings)
})

test('tab handoff keeps the source open without a desktop socket or serializer', async t => {
  const source = { id: 'shell', type: 'ssh' }
  const offer = t.mock.fn(async () => false)
  const finishMove = t.mock.fn()
  const window = {
    store: { tabs: [source], fileTransfers: [], onError: assert.fail, delTab: assert.fail },
    pre: { runGlobalAsync: offer }
  }
  const pane = {
    state: {},
    startupQueue: { queue: [] },
    isViewPaused: () => false,
    attachAddon: { canSuspendForMove: () => true },
    sessionEndpoint: { pid: source.id, attachToken: 'token' },
    term: {},
    serializeAddon: {},
    cmdAddon: {},
    socket: {
      readyState: 1,
      async suspendForMove () {
        pane.serializeAddon = null
        return true
      },
      finishMove
    }
  }
  const move = await load('tab-move', window, {
    'json-deep-copy': require('json-deep-copy'),
    '../common/constants': { remoteDesktopTypes: new Set(), terminalFtpType: 'ftp' },
    '../components/common/ref': {
      pendingTabMoves: new WeakMap(),
      getTerminalRef: () => pane,
      getSftpRef: () => undefined,
      getRemoteViewerRef: () => undefined
    },
    '../components/text-editor/open-text-editor': { hasTabEditor: () => false },
    './tab': { canMoveDuringCommands: () => true, reopenedStatus: () => 'processing' },
    './transfer-list': { offeredTabs: new Set() }
  }, { WebSocket: { OPEN: 1 } })
  const desktop = pane.socket
  pane.socket = { readyState: 1 }
  assert.equal(await move(source.id, 'no-port'), false)
  assert.equal(finishMove.mock.callCount(), 0)
  pane.socket = desktop
  assert.equal(await move(source.id, 'ticket'), false)
  assert.deepEqual(offer.mock.calls.map(c => [...c.arguments]), [
    ['offerTab', 'no-port', null],
    ['offerTab', 'ticket', null]
  ])
  assert.deepEqual(finishMove.mock.calls.map(c => [...c.arguments]), [[false]])
})

test('distinct connections evict the oldest entry and revisits move to the front', async () => {
  const { maxHistory } = require('../../client/common/constants/bookmark.ts')
  const { store } = await setup()
  const initial = store.history
  for (let n = 0; n <= maxHistory; n++) {
    store.addTab({ host: 'host-' + n })
  }
  assert.equal(initial, store.history)
  assert.equal(initial.length, maxHistory)
  assert.equal(initial.at(-1).tab.host, 'host-1')
  const last = initial.at(-1)
  store.addTab({ host: 'host-1' })
  assert.equal(initial[0], last)
  assert.equal(last.count, 2)
  assert.equal(initial.length, maxHistory)
  // Oversized history imported from an older build is trimmed on either path.
  initial.push({ id: 'orphan' }, { id: 'extra' })
  store.addTab({ host: 'host-1' })
  assert.equal(initial.length, maxHistory)
  assert.equal(initial[0].count, 3)
})

test('history snapshots omit live state, remote passwords and ineligible connections', async () => {
  const { store } = await setup()
  const tab = { type: 'electerm-remote', password: 'invitation', host: 'remote', options: { zoom: 2 } }
  store.addTab(tab)
  tab.options.zoom = 4
  assert.deepEqual(store.history[0].tab, { type: 'electerm-remote', host: 'remote', options: { zoom: 2 } })
  store.updateHistory({ ...tab, options: { zoom: 2 }, password: 'changed', keepaliveEnabled: true, isTransporting: true })
  assert.equal(store.history[0].count, 2)
  store.config.disableConnectionHistory = true
  store.addTab({ host: 'ignored' })
  assert.equal(store.history.length, 1)
})
