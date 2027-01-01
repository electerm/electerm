const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

// Load the renderer store in Node with its UI-only dependencies stubbed.
async function loadWidgetStore () {
  const stubs = new Map([
    ['../components/common/message', 'export default { success () {} }'],
    ['../common/constants', 'export const settingMap = {}, settingPanelMobileBreakpoint = 0'],
    ['../common/init-setting-item', 'export default () => {}'],
    ['../common/credential-provider.tsx', 'export const noteWidgets = () => {}']
  ])
  const hook = registerHooks({
    resolve (specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/client/store/widgets.ts')) {
        if (stubs.has(specifier)) {
          return { url: 'data:text/javascript,' + stubs.get(specifier), shortCircuit: true }
        }
        if (specifier.startsWith('../common/')) {
          return resolveClientImport(specifier, context, nextResolve)
        }
      }
      return nextResolve(specifier, context)
    }
  })
  try {
    const { default: widgets } = await import('../../client/store/widgets.ts')
    return { ...widgets }
  } finally {
    hook.deregister()
  }
}

async function mockWidgetStore (t) {
  const values = new Map()
  const store = await loadWidgetStore()
  global.window = {
    store,
    et: { isWebApp: true },
    localStorage: {
      getItem: key => values.get(key),
      setItem: (key, value) => values.set(key, value)
    }
  }
  t.after(() => { delete global.window })
  store.widgetInstances = []
  store.refreshWidgetInstances = async () => {}
  store.autoRunWidgets = []
  return { store, values }
}

test('only an instance result refreshes the host list and merges saved autorun state', async t => {
  const store = await loadWidgetStore()
  const widgetId = 'probe'
  const aiConfig = { baseURLAI: 'http://localhost' }
  const instance = { instanceId: 'running', widgetId, name: 'Probe', config: {}, aiConfig }
  const runGlobalAsync = t.mock.fn(async (command, id) => {
    if (command === 'listWidgetInstances') return [instance]
    if (id === widgetId) return { instanceId: 'running' }
    return 'one-off response'
  })
  global.window = { store, pre: { runGlobalAsync }, getLang: () => ({}) }
  t.after(() => { delete global.window })
  store.autoRunWidgets = [{ id: 17, widgetId }]
  assert.equal(await store.runWidget('once'), 'one-off response')
  assert.equal(runGlobalAsync.mock.callCount(), 1)
  await store.runWidget(widgetId, {})
  const [row] = store.widgetInstances
  assert.equal(row.id, 'running')
  assert.equal(row.title, 'Probe (running)')
  assert.equal(row.autoRun, true)
  assert.equal(row.autoRunId, 17)
  assert.deepEqual(row.aiConfig, aiConfig)
})

test('numeric widget instance IDs survive the run result, host refresh and stop', async t => {
  const { widgetRunResult } = await import('../../client/components/widgets/widget-result.ts')
  const store = await loadWidgetStore()
  const instance = { instanceId: 123, widgetId: 'probe', name: 'Probe', config: {} }
  let running = true
  const runGlobalAsync = async (command, id) => {
    if (command === 'listWidgetInstances') return running ? [instance] : []
    if (command === 'runWidget') return { instanceId: instance.instanceId }
    assert.equal(command, 'stopWidget')
    assert.equal(id, instance.instanceId)
    running = false
  }
  global.window = { store, pre: { runGlobalAsync }, getLang: () => ({}) }
  t.after(() => { delete global.window })
  const { instanceId } = widgetRunResult(await store.runWidget('probe'))
  assert.equal(store.widgetInstances[0].id, instanceId)
  assert.equal(await store.stopWidget(instanceId), true)
  assert.deepEqual(store.widgetInstances, [])
})

test('applying a widget endpoint keeps user preferences and reuses only matching credentials', async t => {
  const { store } = await mockWidgetStore(t)
  window.translate = key => key
  const offer = { baseURLAI: 'http://localhost' }
  const preferences = { roleAI: 'helper', languageAI: 'English' }
  store.activeAIConfig = { ...offer, ...preferences, id: 'active', apiKeyAI: 'private', proxyAI: 'private' }
  store.aiConfigs = [store.activeAIConfig]
  store.newAIConfig = () => ({ apiKeyAI: '', proxyAI: '' })
  store.saveAIConfig = values => {
    const saved = { ...values, id: 'local' }
    store.aiConfigs.push(saved)
    return saved
  }
  store.applyAIConfig = t.mock.fn()
  store.applyWidgetAIConfig(offer)
  store.applyWidgetAIConfig(offer)
  assert.equal(store.aiConfigs.length, 2)
  assert.deepEqual(store.aiConfigs[1], {
    id: 'local', ...offer, ...preferences, nameAI: offer.baseURLAI, apiKeyAI: '', proxyAI: ''
  })
  assert.deepEqual(store.applyAIConfig.mock.calls.map(call => call.arguments), [['local'], ['local']])
})

test('the widget switch and sidebar in different windows enable the same launch entry', async t => {
  const { store: first } = await mockWidgetStore(t)
  const widgetId = 'probe'
  const config = { port: 1234 }
  first.setWidgetAutoRun(widgetId, true, config)

  // The peer has not received the first window's edit yet. Profile commits
  // merge additions by row ID, so both controls must choose the same ID.
  const { store: second } = await mockWidgetStore(t)
  second.widgetInstances = [{ id: 'running', widgetId, config }]
  second.toggleAutoRunWidget(second.widgetInstances[0])
  assert.equal(first.autoRunWidgets.length, 1)
  assert.deepEqual(second.autoRunWidgets, first.autoRunWidgets)
  assert.equal(second.widgetInstances[0].autoRunId, first.autoRunWidgets[0].id)
  second.toggleAutoRunWidget(second.widgetInstances[0])
  assert.deepEqual(second.autoRunWidgets, [])
})

test('disabling autorun clears old duplicate rows and leaves other widgets alone', async t => {
  const { store } = await mockWidgetStore(t)
  const unrelated = { id: 'other', widgetId: 'other', config: {} }
  store.autoRunWidgets = [
    { id: 'old-1', widgetId: 'probe', config: {} },
    { id: 'old-2', widgetId: 'probe', config: {} },
    unrelated
  ]
  store.widgetInstances = ['one', 'two'].map(id => ({
    id, widgetId: 'probe', autoRun: true, autoRunId: 'old-2'
  }))
  store.toggleAutoRunWidget(store.widgetInstances[1])
  assert.deepEqual(store.autoRunWidgets, [unrelated])
  assert.deepEqual(store.widgetInstances.map(i => i.autoRun), [false, false])
})

test('two restored windows start each autorun widget once even when the first start is slow', async t => {
  const { store: first } = await mockWidgetStore(t)
  const { store: second } = await mockWidgetStore(t)
  window.et.isWebApp = false
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const instances = []
  let queue = Promise.resolve()
  const locks = {
    request (name, run) {
      assert.equal(name, 'electerm-widget-autorun')
      queue = queue.then(run)
      return queue
    }
  }
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
  t.after(() => { delete navigator.locks })
  for (const store of [first, second]) {
    store.autoRunWidgets = [{ widgetId: 'slow' }, { widgetId: 'second' }]
    store.refreshWidgetInstances = async () => { store.widgetInstances = [...instances] }
    store.runWidget = async widgetId => {
      instances.push({ widgetId })
      if (widgetId === 'slow') {
        started.resolve()
        await release.promise
      }
      await store.refreshWidgetInstances()
    }
  }
  window.store = first
  const a = first.startAutoRunWidgets()
  await started.promise
  window.store = second
  await second.refreshWidgetInstances()
  const b = second.startAutoRunWidgets()
  await new Promise(resolve => setImmediate(resolve))
  release.resolve()
  await Promise.all([a, b])
  assert.deepEqual(instances.map(item => item.widgetId), ['slow', 'second'])
  assert.deepEqual(second.widgetInstances, instances)
})

test('MCP autorun uses the remembered key across launches', async t => {
  const { store, values } = await mockWidgetStore(t)
  const { rememberApiKey } = await import('../../client/common/widget-api-key.ts')
  async function launch (apiKey) {
    store.autoRunWidgets = [{ widgetId: 'mcp-server', config: { apiKey } }]
    const run = t.mock.fn()
    store.runWidget = run
    await store.startAutoRunWidgets()
    assert.equal(run.mock.callCount(), 1)
    const [widgetId, config] = run.mock.calls[0].arguments
    assert.equal(widgetId, 'mcp-server')
    return config.apiKey
  }

  const legacy = ' legacy-key '
  assert.equal(await launch(legacy), legacy)
  assert.equal(await launch(''), legacy)
  rememberApiKey('mcp-server', 'apiKey', 'replacement-key')
  assert.equal(await launch(legacy), 'replacement-key')
  assert.equal(await launch(''), 'replacement-key')

  values.clear()
  const generated = await launch('')
  assert.match(generated, /^ett_.+/)
  assert.equal(await launch(''), generated)
})

test('a successful server restart updates an existing autorun entry', async t => {
  const { store } = await mockWidgetStore(t)
  for (const [widgetId, password] of [['ssh-server', 'test'], ['local-ftp-server', 'ftppass']]) {
    store.autoRunWidgets = [{ id: 'saved', widgetId, config: { autoRun: true, password } }]
    store.runWidget = t.mock.fn()
    await store.startAutoRunWidgets()
    assert.equal(store.runWidget.mock.calls[0].arguments[1].password, password)

    // The form calls this only after the user starts the widget successfully.
    const replacement = { autoRun: true, password: 'replacement' }
    store.setWidgetAutoRun(widgetId, true, replacement)
    assert.equal(store.autoRunWidgets.length, 1)
    assert.equal(store.autoRunWidgets[0].id, 'saved')
    await store.startAutoRunWidgets()
    assert.deepEqual(store.runWidget.mock.calls[1].arguments, [widgetId, replacement])
  }
})
