const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')

// Load the renderer store in Node with its UI-only dependencies stubbed.
async function loadQuickCommandStore () {
  const stubs = new Map([
    ['../common/constants', 'export const settingMap = {}, qmSortByFrequencyKey = "", qmGroupByLabelKey = "", qmCollapsedLabelsKey = "", isWin = false'],
    ['../components/common/message', 'export default {}'],
    ['../components/common/ref', 'export const refs = new Map()'],
    ['../common/clipboard', 'export const readClipboardAsync = async () => window.clipboardText']
  ])
  const hook = registerHooks({
    resolve (specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/client/store/quick-command.js')) {
        if (stubs.has(specifier)) {
          return { url: 'data:text/javascript,' + stubs.get(specifier), shortCircuit: true }
        }
        if (specifier.startsWith('../')) {
          return nextResolve(specifier + '.js', context)
        }
      }
      return nextResolve(specifier, context)
    }
  })
  try {
    const { default: install } = await import('../../client/store/quick-command.js')
    const { refs } = await import('data:text/javascript,' + stubs.get('../components/common/ref'))
    class Store {}
    install(Store)
    return { store: new Store(), refs }
  } finally {
    hook.deregister()
  }
}

test('{{clipboard}} sends the clipboard text unchanged', async t => {
  global.window = { translate: s => s }
  t.after(() => { delete global.window })
  const { store, refs } = await loadQuickCommandStore()
  const sent = []
  refs.set('term-tab1', { attachAddon: { _sendData: data => sent.push(data) } })
  window.store = Object.assign(store, {
    activeTabId: 'tab1',
    editQuickCommand () {},
    currentQuickCommands: [{
      id: 'qm1',
      name: 'paste',
      commands: [{ command: 'run {{clipboard}} end', enter: false, delay: 0 }]
    }]
  })
  for (const text of ['kill $$', "awk '/a$/'", "grep 'x$' f", 'echo $&', 'pa$$w0rd', 'plain']) {
    sent.length = 0
    window.clipboardText = text
    await store.runQuickCommandItem('qm1')
    assert.equal(sent.join(''), `run ${text} end`)
  }
})
