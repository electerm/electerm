const { test } = require('node:test')
const assert = require('node:assert/strict')

function widgetDom (t, runSync) {
  const events = new Map()
  const nodes = new Set()
  const attrs = new Map()
  global.window = {
    et: { isWebApp: true, basePath: '/web' },
    pre: { runSync, ipcOnEvent: (name, fn) => events.set(name, fn) }
  }
  global.document = {
    body: { appendChild: el => nodes.add(el) },
    createElement () {
      return {
        setAttribute () {},
        remove () { nodes.delete(this) }
      }
    },
    getElementById: id => [...nodes].find(el => el.id === id),
    documentElement: {
      setAttribute: (key, value) => attrs.set(key, value),
      removeAttribute: key => attrs.delete(key)
    }
  }
  t.after(() => {
    delete global.window
    delete global.document
  })
  return { events, nodes, attrs }
}

test('live widget assets take precedence over a late web snapshot and unmount together', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { events, nodes, attrs } = widgetDom(t, () => promise)
  const { initWidgetAssets } = await import('../../client/common/widget-assets.ts')
  initWidgetAssets()
  const update = events.get('widget-assets')
  const asset = {
    instanceId: 'one',
    widgetId: 'demo',
    css: ['ui/app file.css'],
    scripts: false,
    tokens: ['dark'],
    numbers: { gap: 2 },
    settings: { gap: 2 }
  }
  update({}, [asset])
  resolve([])
  await promise
  const [link, style] = nodes
  assert.equal(link.href, '/web/api/widget-assets/demo/files/ui/app%20file.css')
  assert.equal(style.textContent, ':root { --widget-demo-gap: 2; }')
  assert.equal(attrs.get('data-widget-demo'), 'dark')
  update({}, [{ ...asset, tokens: [] }])
  assert.equal(nodes.size, 2)
  assert.equal(attrs.size, 0)
  update({}, [])
  assert.equal(nodes.size, 0)
})

test('the style host supports immediate style maps and asynchronous replies', async t => {
  const { events, nodes } = widgetDom(t, () => ({ then: 'a {}' }))
  const { initWidgetStyleHost, syncWidgetStyles, getWidgetStyle } = await import('../../client/common/widget-style-host.ts')
  initWidgetStyleHost()
  assert.equal(getWidgetStyle('then'), 'a {}')
  const reply = Promise.resolve({ then: 'b {}' })
  window.pre.runSync = () => reply
  syncWidgetStyles()
  await reply
  assert.equal(getWidgetStyle('then'), 'b {}')
  assert.equal(nodes.size, 1)
  events.get('widget-css')({}, { id: 'then', css: '' })
  assert.equal(nodes.size, 0)
})
