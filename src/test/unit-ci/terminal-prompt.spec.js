const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clearPromptLine, isAuthPrompt, matchesExpectLine, readAuthPrompt } = require('../../client/components/terminal/terminal-prompt.ts')

function promptState () {
  return { _lastOutputLine: '', _outputLineTruncated: false, _authPromptAbove: false }
}

test('split prompts retain their raw styling and stay local to each terminal', () => {
  const left = promptState()
  const right = promptState()
  assert.equal(readAuthPrompt(left, '\x1b[31mPass'), null)
  assert.equal(readAuthPrompt(right, 'Verification '), null)
  assert.deepEqual(readAuthPrompt(left, 'word:\x1b['), { raw: '\x1b[31mPassword:\x1b[', password: true })
  assert.equal(isAuthPrompt(left), true)
  assert.equal(isAuthPrompt(right), false)
  assert.deepEqual(readAuthPrompt(right, 'code: '), { raw: 'Verification code: ', password: false })
})

test('a challenge above an empty input field survives cursor controls until visible output', () => {
  const state = promptState()
  assert.deepEqual(readAuthPrompt(state, 'OTP:\r\n'), { raw: 'OTP:', password: false })
  assert.equal(readAuthPrompt(state, '\x1b[?25h\x1b[K'), null)
  assert.equal(state._lastOutputLine, '\x1b[?25h\x1b[K')
  assert.equal(isAuthPrompt(state), true)
  clearPromptLine(state)
  assert.equal(isAuthPrompt(state), true)
  assert.equal(readAuthPrompt(state, 'PS C:\\src\\login> '), null)
  assert.equal(isAuthPrompt(state), false)
})

test('prompt truncation stays on the unfinished line and resets on a new line or discard', () => {
  const state = promptState()
  readAuthPrompt(state, 'x'.repeat(4096))
  assert.equal(state._outputLineTruncated, false)
  readAuthPrompt(state, 'y')
  assert.equal(state._lastOutputLine, 'x'.repeat(4095) + 'y')
  assert.equal(state._outputLineTruncated, true)
  readAuthPrompt(state, '\rReady?')
  assert.equal(state._lastOutputLine, 'Ready?')
  assert.equal(state._outputLineTruncated, false)
  readAuthPrompt(state, 'z'.repeat(4096))
  clearPromptLine(state)
  assert.deepEqual(state, promptState())
})

test('Expect ignores old text across a split style and waits for incomplete controls', () => {
  const old = 'Old?\x1b[3'
  const incoming = '2mNew?\x1b['
  const raw = old + incoming
  assert.equal(matchesExpectLine(raw, 'Old?', incoming.length), false)
  assert.equal(matchesExpectLine(raw, 'New?', incoming.length), null)
  assert.equal(matchesExpectLine(raw + '0m', 'New?', incoming.length + 2), true)
  assert.equal(matchesExpectLine(raw + '2K', 'New?', incoming.length + 2), false)
})
