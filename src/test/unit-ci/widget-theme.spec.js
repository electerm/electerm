const { test } = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')

const base = {
  id: 'example',
  themeConfig: { foreground: '#abc', background: '#333' },
  uiThemeConfig: { main: '#fff', text: '#111' }
}

test('effective background follows UI main until the terminal explicitly overrides it', async () => {
  const { resolveTheme } = await import('../../client/common/resolve-theme.js')
  assert.equal(resolveTheme(base).themeConfig.background, '#fff')
  assert.equal(resolveTheme({ themeConfig: base.themeConfig }).themeConfig.background, '#333')
  const overrides = { uiThemeConfig: { main: '#222' } }
  assert.equal(resolveTheme(base, overrides).themeConfig.background, '#222')
  overrides.themeConfig = { background: '#222' }
  overrides.uiThemeConfig.main = '#444'
  const effective = resolveTheme(base, overrides)
  assert.equal(effective.themeConfig.background, '#222')
  assert.equal(effective.uiThemeConfig['terminal-background'], '#222')
  assert.equal(effective.uiThemeConfig.main, '#444')
  assert.equal(base.themeConfig.background, '#333')
  assert.equal(base.uiThemeConfig.main, '#fff')
})

function worker (host, settings) {
  const messages = []
  const channel = host.attach({
    postMessage: message => messages.push(structuredClone(message))
  }, settings)
  return {
    messages,
    subscribe: () => channel.receive({ method: 'subscribeTheme', hook: 1 }),
    unsubscribe: () => channel.receive({ method: 'unsubscribeTheme', hook: 1 }),
    reply: (message, patch) => channel.receive({ method: 'themeResult', request: message.request, patch }),
    dispose: channel.dispose
  }
}

test('theme hooks compose in mount order, validate colors and roll back independently', async () => {
  const { createWidgetThemeHost } = await import('../../client/common/widget-theme.js')
  const results = []
  const host = createWidgetThemeHost(theme => results.push(theme))
  const first = worker(host, { background: '#123456' })
  const second = worker(host)
  second.subscribe()
  first.subscribe()
  host.setTheme(base)
  const input = first.messages[0].detail
  assert.equal(input.themeConfig.background, '#fff')
  assert.deepEqual(input.settings, { background: '#123456' })
  assert.equal(second.messages.length, 0)
  first.reply(first.messages[0], {
    uiThemeConfig: { main: '#222', text: 'red; color: blue', unknown: '#aaa' },
    themeConfig: { background: input.settings.background, selectionBackground: 'rgba(1, 2, 3, 0.5)' }
  })
  await tick()
  const next = second.messages[0].detail
  assert.deepEqual(next.settings, {})
  assert.equal(next.themeConfig.background, '#123456')
  assert.deepEqual(next.uiThemeConfig, { main: '#222', text: '#111' })
  second.reply(second.messages[0], {
    themeConfig: { background: '#456', foreground: 42, selectionBackground: 'rgba(999,0,0,1)' }
  })
  await tick()
  assert.deepEqual(results, [{
    themeConfig: { foreground: '#abc', background: '#456', selectionBackground: 'rgba(1, 2, 3, 0.5)' },
    uiThemeConfig: { main: '#222', text: '#111', 'terminal-background': '#456' }
  }])
  second.unsubscribe()
  first.reply(first.messages[1], { uiThemeConfig: { main: '#666' } })
  await tick()
  assert.equal(results[1].themeConfig.background, '#666')
  first.dispose()
  assert.equal(results[2], null)
  assert.equal(base.themeConfig.background, '#333')
  assert.equal(base.uiThemeConfig.main, '#fff')
})

test('hooks see rgba terminal colors and can reuse them without changing opaque backgrounds', async () => {
  const { createWidgetThemeHost } = await import('../../client/common/widget-theme.js')
  const results = []
  const host = createWidgetThemeHost(theme => results.push(theme))
  const client = worker(host)
  client.subscribe()
  const foreground = 'rgba(230, 220, 210, 1)'
  const cursor = 'rgba(1,2,3,0.8)'
  host.setTheme({ ...base, themeConfig: { foreground, cursor } })
  const [message] = client.messages
  assert.deepEqual(message.detail.themeConfig, { foreground, cursor, background: '#fff' })
  client.reply(message, {
    themeConfig: { cursor: foreground, background: cursor },
    uiThemeConfig: { main: cursor }
  })
  await tick()
  assert.deepEqual(results[0].themeConfig, { foreground, cursor: foreground, background: '#fff' })
  assert.equal(results[0].uiThemeConfig.main, '#fff')
})

test('stale, unrelated and stopped workers cannot commit a theme', async () => {
  const { createWidgetThemeHost } = await import('../../client/common/widget-theme.js')
  const results = []
  const host = createWidgetThemeHost(theme => results.push(theme))
  const active = worker(host)
  const other = worker(host)
  active.subscribe()
  host.setTheme(base)
  host.setTheme({ ...base, id: 'new' })
  const [old, current] = active.messages
  assert.equal(current.detail.id, 'new')
  const patch = { themeConfig: { background: '#123' } }
  active.reply(old, patch)
  other.reply(current, patch)
  await tick()
  assert.deepEqual(results, [])
  active.dispose()
  active.reply(current, patch)
  await tick()
  assert.deepEqual(results, [null])
})

test('a timed out hook does not block later widgets', { timeout: 2000 }, async () => {
  const { createWidgetThemeHost } = await import('../../client/common/widget-theme.js')
  const finished = Promise.withResolvers()
  const host = createWidgetThemeHost(finished.resolve, 20)
  const slow = worker(host)
  slow.subscribe()
  const fast = host.attach({
    postMessage ({ request }) {
      fast.receive({ method: 'themeResult', request, patch: { themeConfig: { cursor: '#fff' } } })
    }
  })
  fast.receive({ method: 'subscribeTheme', hook: 1 })
  host.setTheme(base)
  assert.equal((await finished.promise).themeConfig.cursor, '#fff')
})
