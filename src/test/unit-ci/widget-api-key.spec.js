const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')

// Load the renderer store in Node with its UI-only dependencies stubbed.
async function loadWidgetStore () {
  const stubs = new Map([
    ['../components/common/message', 'export default {}'],
    ['../common/constants', 'export const settingMap = {}, settingPanelMobileBreakpoint = 0'],
    ['../common/init-setting-item', 'export default () => {}'],
    ['../common/credential-provider.jsx', 'export const noteWidgets = () => {}']
  ])
  const hook = registerHooks({
    resolve (specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/client/store/widgets.js')) {
        if (stubs.has(specifier)) {
          return { url: 'data:text/javascript,' + stubs.get(specifier), shortCircuit: true }
        }
        if (specifier.startsWith('../common/')) {
          return nextResolve(specifier + '.js', context)
        }
      }
      return nextResolve(specifier, context)
    }
  })
  try {
    const { default: install } = await import('../../client/store/widgets.js')
    class Store {}
    install(Store)
    return new Store()
  } finally {
    hook.deregister()
  }
}

test('MCP autorun uses the remembered key across launches', async t => {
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
  const { rememberApiKey } = await import('../../client/common/widget-api-key.js')
  store.widgetInstances = []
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
