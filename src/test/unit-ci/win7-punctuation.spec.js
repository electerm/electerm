const { test } = require('node:test')
const assert = require('node:assert/strict')

test('Win7 IME commits punctuation once without changing the textarea', async () => {
  const { bindWin7Punctuation } = await import('../../client/components/terminal/win7-punctuation.js')
  const textarea = new EventTarget()
  const sent = []
  bindWin7Punctuation({ textarea, input: (...args) => sent.push(args) })
  function fire (type, props) {
    return textarea.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props))
  }
  const insert = { inputType: 'insertText', data: '，' }
  fire('keydown', { keyCode: 229 })
  assert.equal(fire('beforeinput', insert), false)
  assert.equal(fire('beforeinput', { ...insert, data: '。' }), false)
  assert.equal(fire('beforeinput', { ...insert, isComposing: true }), true)
  assert.equal(fire('beforeinput', { ...insert, inputType: 'insertFromPaste' }), true)
  assert.equal(fire('beforeinput', { ...insert, data: ',' }), true)
  fire('keyup', {})
  assert.equal(fire('beforeinput', insert), true)
  assert.deepEqual(sent, [['，', true], ['。', true]])
})
