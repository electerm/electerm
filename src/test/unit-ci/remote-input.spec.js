const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRemoteInput } = require('../../app/lib/remote-input')

// No Electron or native input library. Only record the calls the adapter makes.
function setup (platform) {
  const calls = []
  const record = method => (...args) => calls.push([method, ...args])
  const robot = {
    setMouseDelay: record('mouseDelay'),
    setKeyboardDelay: record('keyDelay'),
    updateScreenMetrics: record('update'),
    keyToggle: record('key'),
    mouseToggle: record('button'),
    mouseClick: record('click'),
    moveMouse: record('move'),
    dragMouse: record('drag'),
    scrollMouse: record('scroll')
  }
  const { handle, release } = createRemoteInput(robot, { x: 10, y: 20, width: 800, height: 600, scaleFactor: 2 }, platform)
  assert.deepEqual(calls.splice(0), [['mouseDelay', 0], ['keyDelay', 0], ['update']])
  const key = (code, down = true) => handle({ type: 'key', code, down })
  return { handle, release, key, calls, robot }
}

test('macOS uses points and emits drag events from mouse down through release', () => {
  const { handle, calls } = setup('darwin')
  handle({ type: 'button', button: 0, down: true, x: 0, y: 0 })
  handle({ type: 'move', x: 0.5, y: 0.5 })
  handle({ type: 'button', button: 0, down: false, x: 1, y: 1 })
  handle({ type: 'move', x: 1, y: 0 })
  assert.deepEqual(calls, [
    ['move', 10, 20], ['button', 'down', 'left'],
    ['drag', 410, 320, 'left'],
    ['drag', 809, 619, 'left'], ['button', 'up', 'left'],
    ['move', 809, 20]
  ])
})

test('macOS sends a double click without leaving a mouse button held', () => {
  const { handle, calls, release } = setup('darwin')
  const button = { type: 'button', x: 0, y: 0, button: 0 }
  for (const clicks of [1, 2]) {
    handle({ ...button, clicks, down: true })
    handle({ ...button, clicks, down: false })
  }
  release()
  assert.equal(calls.some(([name]) => name === 'drag'), false)
  assert.deepEqual(calls.filter(([name]) => ['click', 'button'].includes(name)), [
    ['button', 'down', 'left'], ['button', 'up', 'left'], ['click', 'left', true]
  ])
})

test('Windows and X11 scale display coordinates and translate wheel units', () => {
  const wheel = { type: 'wheel', dx: 100, dy: -100, x: 1, y: 1 }
  const win = setup('win32')
  win.handle(wheel)
  assert.deepEqual(win.calls, [['move', 1619, 1239], ['scroll', -120, 120]])
  const linux = setup('linux')
  linux.handle({ ...wheel, dx: 50, dy: -20 })
  linux.handle({ ...wheel, dx: 50, dy: -80 })
  linux.handle({ ...wheel, dx: 1e100, dy: 0 })
  assert.deepEqual(linux.calls.filter(([name]) => name === 'scroll'), [['scroll', -1, 1], ['scroll', -12, 0]])
})

test('keyboard translation covers standard keyboard, editing, arrows and numpad', () => {
  const { key, calls } = setup('win32')
  const names = [
    ['KeyQ', 'q'], ['Digit0', '0'], ['F12', 'f12'], ['F24', 'f24'],
    ['ControlLeft', 'control'], ['AltRight', 'alt'], ['ShiftLeft', 'shift'],
    ['Backslash', '\\'], ['Quote', "'"], ['Period', '.'], ['BracketRight', ']'],
    ['ArrowLeft', 'left'], ['PageDown', 'pagedown'], ['Escape', 'escape'],
    ['Numpad7', 'numpad_7'], ['NumpadAdd', 'numpad_+'], ['NumpadEnter', 'enter']
  ]
  for (const [code, name] of names) {
    assert.equal(key(code), true)
    assert.equal(key(code, false), true)
    assert.deepEqual(calls.splice(0), [['key', name, 'down', []], ['key', name, 'up']])
  }
  const linux = setup('linux')
  for (const code of ['NumpadAdd', 'NumpadMultiply', 'NumLock']) {
    assert.equal(linux.key(code), false)
    assert.equal(linux.key(code, false), false)
  }
  linux.key('Numpad7')
  assert.deepEqual(linux.calls, [['key', '7', 'down', []]])
})

test('printable host layout labels keep their native key through repeats and release', () => {
  const { handle, key, calls } = setup('win32')
  const press = (code, label) => handle({ type: 'key', code, down: true }, { [code]: label })
  press('KeyY', 'z')
  press('KeyY', 'y')
  key('KeyY', false)
  press('KeyA', 'q')
  key('KeyA', false)
  press('BracketRight', '+')
  key('BracketRight', false)
  press('IntlBackslash', '<')
  key('IntlBackslash', false)
  press('ShiftLeft', 'a')
  assert.equal(press('KeyA', 'command'), false)
  assert.equal(press('unknown', 'a'), false)
  assert.deepEqual(calls, [
    ['key', 'z', 'down', []], ['key', 'z', 'down', []], ['key', 'z', 'up'],
    ['key', 'q', 'down', []], ['key', 'q', 'up'],
    ['key', '+', 'down', []], ['key', '+', 'up'],
    ['key', '<', 'down', []], ['key', '<', 'up'],
    ['key', 'shift', 'down', []]
  ])
})

test('unsupported host characters never press a different physical key', () => {
  const german = { Minus: 'ß', Slash: '-' }
  for (const platform of ['darwin', 'win32', 'linux']) {
    const { handle, calls, release } = setup(platform)
    for (const down of [true, false]) {
      assert.equal(handle({ type: 'key', code: 'Minus', down }, german), false)
      assert.equal(handle({ type: 'key', code: 'Slash', down }, german), true)
    }
    release()
    assert.deepEqual(calls, [['key', '-', 'down', []], ['key', '-', 'up']])
  }
})

test('X11 keypad fallbacks require an unshifted main key on the current host layout', () => {
  const { handle, calls } = setup('linux')
  const german = { Digit7: '7', Slash: '-', BracketRight: '+', NumpadDivide: '/', Numpad7: '7' }
  const french = { Digit1: '&', Numpad1: '1', Comma: ';', Period: ':', NumpadComma: ',' }
  const press = (code, layout, down = true) => handle({ type: 'key', code, down }, layout)
  assert.equal(press('NumpadDivide', german), false)
  assert.equal(press('Numpad1', french), false)
  assert.equal(press('NumpadComma', french), false)
  assert.equal(press('NumpadEqual', german), false)
  assert.equal(press('NumpadDecimal', french), false)
  assert.deepEqual(calls, [])
  for (const code of ['Numpad7', 'NumpadAdd', 'NumpadSubtract']) {
    assert.equal(press(code, german), true)
    assert.equal(press(code, french, false), true)
  }
  assert.deepEqual(calls, [
    ['key', '7', 'down', []], ['key', '7', 'up'],
    ['key', '+', 'down', []], ['key', '+', 'up'],
    ['key', '-', 'down', []], ['key', '-', 'up']
  ])
})

test('Windows keypad divide only uses a main slash that the host can type unshifted', () => {
  const { handle, key, calls } = setup('win32')
  const divide = { type: 'key', code: 'NumpadDivide', down: true }
  assert.equal(handle(divide, { Slash: '-', Digit7: '7', NumpadDivide: '/' }), false)
  assert.equal(handle(divide, { Slash: '/', NumpadDivide: '/' }), true)
  key('Slash')
  key('NumpadDivide', false)
  assert.deepEqual(calls, [['key', '/', 'down', []], ['key', '/', 'down', []]])
  key('Slash', false)
  assert.deepEqual(calls.at(-1), ['key', '/', 'up'])
})

test('macOS keeps the first printable layout across shares using the same RobotJS addon', () => {
  const { handle, release, calls, robot } = setup('darwin')
  const us = { KeyY: 'y', KeyZ: 'z' }
  const german = { KeyY: 'z', KeyZ: 'y', Minus: 'ß' }
  const down = code => ({ type: 'key', code, down: true })
  handle(down('ShiftLeft'), german)
  assert.equal(handle(down('Minus'), german), false)
  handle(down('KeyY'), us)
  release()
  const next = createRemoteInput(robot, { x: 0, y: 0, width: 800, height: 600 }, 'darwin')
  calls.length = 0
  next.handle({ ...down('KeyZ'), label: 'a' }, german)
  next.release()
  assert.deepEqual(calls, [['key', 'z', 'down', []], ['key', 'z', 'up']])
})

test('unsupported platform keys never reach RobotJS, including X11 Shift Lock', () => {
  for (const [platform, codes] of [
    ['linux', ['CapsLock', 'NumLock', 'ContextMenu']],
    ['darwin', ['NumLock', 'ContextMenu', 'PrintScreen', 'Insert', 'F21', 'F22', 'F23', 'F24']]
  ]) {
    const { calls, key, release } = setup(platform)
    for (const code of codes) {
      assert.equal(key(code), false, code)
      assert.equal(key(code, false), false, code)
    }
    release()
    assert.deepEqual(calls, [])
  }
  for (const platform of ['darwin', 'win32']) {
    const { key, calls } = setup(platform)
    key('CapsLock')
    key('CapsLock', false)
    assert.deepEqual(calls, [['key', 'capslock', 'down', []], ['key', 'capslock', 'up']])
  }
})

test('Windows Alt stays pressed until both physical keys are released', () => {
  const { key, calls } = setup('win32')
  key('AltLeft')
  key('AltRight')
  calls.length = 0
  key('AltLeft', false)
  assert.deepEqual(calls, [])
  key('AltRight', false)
  assert.deepEqual(calls, [['key', 'alt', 'up']])
})

test('blur and teardown release all held keys and buttons once, including repeats', () => {
  const { key, calls, handle, release } = setup('darwin')
  key('MetaLeft')
  key('ShiftRight')
  key('KeyV')
  key('KeyV')
  assert.deepEqual(calls.at(-1), ['key', 'v', 'down', ['command', 'shift']])
  handle({ type: 'button', button: 2, down: true, x: 0, y: 0 })
  handle({ type: 'button', button: 1, down: true, x: 0, y: 0 })
  calls.length = 0
  handle({ type: 'release' })
  release()
  assert.deepEqual(calls, [
    ['button', 'up', 'right'], ['button', 'up', 'middle'],
    ['key', 'v', 'up'], ['key', 'shift', 'up'], ['key', 'command', 'up']
  ])
})

test('failed or unsupported native keys do not prevent cleanup of other keys', () => {
  const { key, robot, release, calls } = setup('darwin')
  const toggle = robot.keyToggle
  robot.keyToggle = (name, action, flags) => {
    if (name === 'home' || (name === 'a' && action === 'up')) throw new Error('unavailable')
    toggle(name, action, flags)
  }
  key('MetaLeft')
  key('MetaRight')
  key('MetaLeft', false)
  assert.equal(key('Home'), false)
  key('KeyA')
  release()
  assert.deepEqual(calls.filter(([, , action]) => action === 'up').map(([, name]) => name), ['command'])
})

test('invalid input and unsolicited ups do not affect the local desktop', () => {
  const { handle, calls } = setup('linux')
  for (const event of [
    null, [], 'key', {}, { type: 'mouseClick' },
    { type: 'move', x: NaN, y: 0 }, { type: 'move', x: 1.01, y: 0 }, { type: 'move', x: 0, y: '1' },
    { type: 'button', x: 0, y: 0, button: 1, down: false }, { type: 'button', x: 0, y: 0, button: 3, down: true },
    { type: 'wheel', x: 0, y: 0, dx: Infinity, dy: 0 }, { type: 'wheel', x: 0, y: 0, dy: -10 },
    { type: 'key', code: 'KeyA', down: 1 }, { type: 'key', code: 'ShiftLeft', down: false },
    { type: 'key', code: 'constructor', down: true }, { type: 'key', code: 'audio_play', down: true }
  ]) assert.equal(handle(event), false)
  assert.deepEqual(calls, [])
})
