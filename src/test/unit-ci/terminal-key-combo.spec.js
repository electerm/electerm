/**
 * terminal-key-combo: the shortcut string a key event maps to, and the one
 * rule the terminal applies on top of it — inside the alternate buffer a
 * full-screen app (tmux, vim, less) keeps bare Ctrl+V, so only an explicit
 * variant such as Ctrl+Shift+V pastes there (#4656, and #3115 for why Ctrl+V
 * must stay with vim).
 */

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const load = async () => import(
  '../../client/components/shortcuts/terminal-key-combo.ts'
)

const key = (init = {}) => ({
  type: 'keydown',
  code: 'KeyV',
  key: 'v',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init
})

test('shortcut helpers match the physical key, event type and platform modifier', async () => {
  const { default: keyPressed } = await import('../../client/common/key-pressed.ts')
  const { default: shiftPressed } = await import('../../client/common/key-shift-pressed.ts')
  const { default: controlPressed } = await import('../../client/common/key-control-pressed.ts')
  const { isMacJs } = await import('../../client/common/platform.ts')
  const event = key({ key: 'V', shiftKey: true })
  assert.equal(keyPressed(event, 'keyv', 'keydown'), true)
  assert.equal(keyPressed(event, 'V'), false)
  assert.equal(keyPressed(event, 'KeyV', 'keyup'), false)
  assert.equal(keyPressed({ type: 'click' }, 'KeyV'), false)
  assert.equal(keyPressed({ type: 'storage', key: 'v' }, 'KeyV'), false)
  assert.equal(shiftPressed({ type: 'keydown', shiftKey: 'yes' }), false)
  assert.equal(shiftPressed(event), true)
  assert.equal(shiftPressed({ type: 'focus' }), false)
  assert.equal(controlPressed(key({ metaKey: true })), isMacJs)
  assert.equal(controlPressed(key({ ctrlKey: true })), !isMacJs)
  assert.equal(controlPressed(key({ ctrlKey: true, metaKey: true })), false)
})

test('Shift inverts Backspace and Shift+Enter expands only supported escapes', async () => {
  const { backspaceSequence, shiftEnterSequence } = await import('../../client/common/terminal-key-sequences.ts')
  assert.equal(backspaceSequence('^H'), '\x08')
  assert.equal(backspaceSequence('^H', true), '\x7f')
  assert.equal(backspaceSequence('^?'), '\x7f')
  assert.equal(backspaceSequence('^?', true), '\x08')
  assert.equal(shiftEnterSequence(), '\n')
  assert.equal(shiftEnterSequence('\\r\\n\\t\\\\n\\x41\\'), '\r\n\t\\n\\x41\\')
})

describe('getKeyCombo', () => {
  test('maps modifier + key to the config string', async () => {
    const { getKeyCombo } = await load()
    assert.equal(getKeyCombo(key({ ctrlKey: true })), 'ctrl+v')
    assert.equal(getKeyCombo(key({ ctrlKey: true, shiftKey: true })), 'ctrl+shift+v')
    assert.equal(getKeyCombo(key({ metaKey: true })), 'meta+v')
  })

  test('Win+V can send Ctrl+V without a physical key code (#2725)', async () => {
    const { getKeyCombo, isAltBufferPasteCombo } = await load()
    for (const code of ['', 'Unidentified', undefined]) {
      const combo = getKeyCombo(key({ code, ctrlKey: true, keyCode: 86 }))
      assert.equal(combo, 'ctrl+v')
      assert.equal(isAltBufferPasteCombo(combo, 'ctrl+v,ctrl+shift+v', false), false)
    }
  })

  test('the missing-code fallback is limited to plain Ctrl+V keydown', async () => {
    const { getKeyCombo } = await load()
    const paste = key({ code: '', ctrlKey: true, keyCode: 86 })
    for (const init of [
      { key: 'c', keyCode: 67 }, { ctrlKey: false }, { altKey: true },
      { metaKey: true }, { shiftKey: true }, { type: 'keyup' }, { isComposing: true },
      { getModifierState: name => name === 'AltGraph' }
    ]) {
      assert.equal(getKeyCombo({ ...paste, ...init }), '')
    }
    assert.equal(getKeyCombo({ ...paste, code: 'KeyB' }), 'ctrl+b')
  })

  test('a key with no modifier belongs to the program, not a shortcut', async () => {
    const { getKeyCombo } = await load()
    assert.equal(getKeyCombo(key()), '')
    assert.equal(getKeyCombo(key({ key: 'Enter', code: 'Enter' })), '')
  })

  test('named keys use the same characters the config uses', async () => {
    const { getKeyCombo } = await load()
    assert.equal(
      getKeyCombo(key({ code: 'ArrowUp', key: 'ArrowUp', metaKey: true })),
      'meta+↑'
    )
    assert.equal(
      getKeyCombo(key({ code: 'BracketLeft', key: '[', ctrlKey: true })),
      'ctrl+['
    )
  })

  test('ignores key releases, composition, lone modifiers and incomplete events', async () => {
    const { getKeyCombo } = await load()
    for (const init of [
      { type: 'keyup' }, { type: 'keypress' }, { isComposing: true },
      { code: 'ShiftLeft' }, { code: 'ControlRight' }, { code: 'MetaLeft' },
      { code: 'AltRight' }, { code: '' }, { code: 'Unidentified' },
      { getModifierState: name => name === 'AltGraph' }, { type: 'mousedown', button: 0 }
    ]) {
      assert.equal(getKeyCombo(key({ ctrlKey: true, ...init })), '')
    }
  })

  test('wheel bindings need a modifier and vertical movement', async () => {
    const { getKeyCombo } = await load()
    const wheel = { type: 'wheel', metaKey: true }
    assert.equal(getKeyCombo({ ...wheel, deltaY: -5 }), 'meta+▲')
    assert.equal(getKeyCombo({ ...wheel, deltaY: 2 }), 'meta+▼')
    assert.equal(getKeyCombo({ ...wheel, deltaY: 0 }), '')
    assert.equal(getKeyCombo({ type: 'wheel', deltaY: -1 }), '')
  })

  test('middle click is the wheel shortcut', async () => {
    const { getKeyCombo } = await load()
    assert.equal(
      getKeyCombo({ type: 'mousedown', button: 1 }),
      'mouseWheel'
    )
  })
})

describe('matchesShortcut', () => {
  test('numbered tabs use the physical number row on every platform', async () => {
    const { getKeyCombo, matchesShortcut, shortcutAlternatives } = await load()
    const { default: shortcuts } = await import('../../client/components/shortcuts/shortcuts-defaults.ts')
    const binding = shortcuts().find(s => s.name === 'app_switchToTab')
    assert.equal(binding.shortcut, 'alt+1-9')
    assert.equal(binding.shortcutMac, binding.shortcut)
    for (let i = 1; i <= 9; i++) {
      const combo = getKeyCombo(key({ code: 'Digit' + i, key: '¡', altKey: true }))
      assert.ok(matchesShortcut(combo, binding.shortcut))
      assert.ok(!matchesShortcut(combo, 'ctrl+alt+1-9'))
    }
    assert.ok(shortcutAlternatives('ctrl+alt+1-9').includes('ctrl+alt+9'))
    for (const combo of ['alt+0', 'alt+n1', 'shift+alt+2', 'alt+n']) {
      assert.ok(!matchesShortcut(combo, binding.shortcut))
    }
  })

  test('a shortcut can list several combos', async () => {
    const { matchesShortcut } = await load()
    assert.equal(matchesShortcut('ctrl+shift+v', 'ctrl+v,ctrl+shift+v'), true)
    assert.equal(matchesShortcut('ctrl+v', 'ctrl+v,ctrl+shift+v'), true)
    assert.equal(matchesShortcut('ctrl+c', 'ctrl+v,ctrl+shift+v'), false)
  })

  test('matches recorded chords against saved aliases, whitespace and literal comma keys', async () => {
    const { matchesShortcut } = await load()
    assert.ok(matchesShortcut('ctrl+↑', 'ctrl+ArrowUp'))
    assert.ok(matchesShortcut('ctrl+shift+k', 'alt+j, Shift+Ctrl+KeyK'))
    assert.ok(matchesShortcut('ctrl+,', 'ctrl+,, alt+j'))
    assert.ok(matchesShortcut('alt+j', 'ctrl+,, alt+j'))
    assert.ok(!matchesShortcut('ctrl+k', { shortcut: 'ctrl+k' }))
  })

  test('an unbound shortcut matches nothing', async () => {
    const { matchesShortcut } = await load()
    assert.equal(matchesShortcut('', ''), false)
    assert.equal(matchesShortcut('ctrl+v', ''), false)
  })
})

describe('isAltBufferPasteCombo', () => {
  const PASTE = 'ctrl+v,ctrl+shift+v'

  test('bare Ctrl+V stays with the full-screen app', async () => {
    const { isAltBufferPasteCombo } = await load()
    assert.equal(isAltBufferPasteCombo('ctrl+v', PASTE, false), false)
  })

  test('Ctrl+Shift+V is paste', async () => {
    const { isAltBufferPasteCombo } = await load()
    assert.equal(isAltBufferPasteCombo('ctrl+shift+v', PASTE, false), true)
  })

  test('a combo that is not the paste shortcut is never paste', async () => {
    const { isAltBufferPasteCombo } = await load()
    assert.equal(isAltBufferPasteCombo('ctrl+shift+c', PASTE, false), false)
    assert.equal(isAltBufferPasteCombo('', PASTE, false), false)
  })

  test('on macOS Cmd+V is paste — xterm sends no key for it', async () => {
    const { isAltBufferPasteCombo } = await load()
    assert.equal(isAltBufferPasteCombo('meta+v', 'meta+v', true), true)
  })
})

test('agent shortcut names round-trip through the keyboard handler', async () => {
  const { normalizeShortcut } = await import('../../client/components/shortcuts/get-key-char.ts')
  const { getKeyCombo } = await load()
  for (const [input, code] of [
    ['ctrl+arrowleft', 'ArrowLeft'], ['Ctrl+←', 'ArrowLeft'], ['ctrl+KeyZ', 'KeyZ'],
    ['ctrl+NumpadAdd', 'NumpadAdd'], ['ctrl++', 'NumpadAdd'], ['ctrl+F12', 'F12'],
    ['ctrl+numpadequal', 'NumpadEqual'], ['ctrl+Convert', 'Convert'], ['ctrl+NonConvert', 'NonConvert'],
    ['ctrl+Help', 'Help'], ['ctrl+BrowserBack', 'BrowserBack'], ['ctrl+MediaPlayPause', 'MediaPlayPause'],
    ['ctrl+Digit1', 'Digit1'], ['ctrl+tab', 'Tab'], ['ctrl+Comma', 'Comma'], ['ctrl+,', 'Comma']
  ]) {
    assert.equal(normalizeShortcut(input), getKeyCombo(key({ code, ctrlKey: true })))
  }
  for (const input of ['ctrl+notakey', 'alt+alt+a', 'hello']) {
    assert.equal(normalizeShortcut(input), undefined)
  }
  assert.equal(normalizeShortcut(''), '')
})

test('native hotkey modifiers and punctuation identify the registered shortcut', async () => {
  const { toAccelerator, fromAccelerator } = await import('../../client/components/shortcuts/native-hotkey.ts')
  assert.equal(toAccelerator('ctrl+'), undefined)
  assert.equal(fromAccelerator('CmdOrCtrl+2', { mac: true }), 'meta+2')
  assert.equal(fromAccelerator('CommandOrControl+2', { mac: false }), 'ctrl+2')
  assert.equal(fromAccelerator('Control+Plus'), 'ctrl+shift+=')
  assert.equal(fromAccelerator('Option+?'), 'shift+alt+/')
  for (const mac of [true, false]) {
    for (const combo of ['ctrl+2', 'meta+2', 'ctrl+meta+↓', 'alt+n2', 'ctrl++', 'shift+alt+*', 'ctrl+,']) {
      assert.equal(fromAccelerator(toAccelerator(combo, { mac }), { mac }), combo)
    }
  }
})

test('native hotkeys and physical shortcuts agree on French AZERTY', async () => {
  const { fromAccelerator, toAccelerator } = await import('../../client/components/shortcuts/native-hotkey.ts')
  const layout = new Map([['KeyA', 'q'], ['KeyQ', 'a'], ['Semicolon', 'm'], ['KeyM', ','], ['Digit2', 'é']])
  assert.equal(fromAccelerator('Control+A', { layout }), 'ctrl+q')
  assert.equal(toAccelerator('ctrl+a', { layout }), 'Control+Q')
  assert.equal(toAccelerator('ctrl+;', { layout }), 'Control+M')
  assert.equal(fromAccelerator('Control+2', { layout }), 'ctrl+2')
  assert.equal(fromAccelerator('Control+numdiv', { layout: new Map([['KeyM', '/']]) }), 'ctrl+/')
})

test('native registration cannot substitute another physical key on German QWERTZ', async () => {
  const { fromAccelerator, toAccelerator } = await import('../../client/components/shortcuts/native-hotkey.ts')
  const layout = new Map([['Minus', 'ß'], ['Slash', '-']])
  assert.equal(toAccelerator('ctrl+shift+-', { layout }), undefined)
  assert.equal(toAccelerator('ctrl+shift+/', { layout }), 'Control+Shift+-')
  assert.equal(fromAccelerator('Control+Shift+-', { layout }), 'ctrl+shift+/')
})
