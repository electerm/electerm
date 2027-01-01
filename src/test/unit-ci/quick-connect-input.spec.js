const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const parser = require('../../client/common/parse-quick-connect.ts')

// Drive the input callbacks with the real link parser, without opening a session.
async function quickConnect (batch) {
  const input = require.resolve('../../client/components/tabs/quick-connect.tsx')
  const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
  const tabs = []
  const window = {
    translate: key => key,
    openTabBatch: 3,
    store: { parseQuickConnect: parser.parseQuickConnect, addTab: tab => tabs.push(tab) }
  }
  let state
  const stubs = {
    react: {
      useRef: () => ({ current: null }),
      useEffect () {},
      useState: initial => typeof initial === 'boolean'
        ? [true, () => {}]
        : [state ?? initial, next => { state = next }]
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    antd: { Space: { Compact: 'div' }, Button: 'button', Input: 'input' },
    '../../common/parse-quick-connect': parser
  }
  const module = {}
  runInNewContext(output[0].code, { module, window, require: id => stubs[id] || {} })
  const render = () => module.exports({ inputOnly: true, batch }).props.children[1].props
  function edit (value, data = value, inputType = 'insertFromPaste') {
    const target = { value, selectionStart: value.length }
    render().onInput({ target, currentTarget: target, nativeEvent: { data, inputType } })
  }
  return { tabs, window, render, edit }
}

test('Enter forwards the parsed options and uses the calling pane, including pane zero', async () => {
  const { tabs, window, render, edit } = await quickConnect(0)
  const link = 'ssh://user@example.org?opts={"batch":2,"from":"link","futureSetting":{"mode":"test"}}'
  edit(link)
  render().onPressEnter()
  assert.deepEqual({ ...tabs[0] }, { ...parser.parseQuickConnect(link), from: 'quickConnect', batch: 0 })
  assert.equal(Object.hasOwn(window, 'openTabBatch'), false)
  assert.equal(render().value, '')
})

test('sidebar edits keep the hidden password for an address edit and discard it on full replacement', async () => {
  const { tabs, render, edit } = await quickConnect()
  const link = 'electerm-remote://:a%40b@127.0.0.1?encodedUserInfo=1'
  const mask = 'electerm-remote://:********@'
  edit(link)
  assert.equal(render().value, mask + '127.0.0.1?encodedUserInfo=1')
  edit(render().value, null, '') // Context menu replays a plain input event.
  edit(mask + '127.0.0.2', '127.0.0.2')
  render().onPressEnter()
  assert.equal(tabs[0].host, '127.0.0.2')
  assert.equal(tabs[0].password, 'a@b')
  assert.equal(tabs[0].batch, undefined)

  edit(link)
  edit(render().value)
  render().onPressEnter()
  assert.equal(tabs[1].password, undefined)
})
