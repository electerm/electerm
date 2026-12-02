const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let getArrowAlias

before(async () => {
  const mod = await import('../../client/components/shortcuts/arrow-key-alias.js')
  getArrowAlias = mod.getArrowAlias
})

function keyEvent (code, extra = {}) {
  return {
    type: 'keydown',
    code,
    key: code.replace(/^Key/, '').toLowerCase(),
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    altKey: false,
    ...extra
  }
}

describe('arrow key aliases', () => {
  test('maps the default alt+i/k/j/l to arrows', () => {
    assert.equal(getArrowAlias(keyEvent('KeyI', { altKey: true }), {}, false), 'Up')
    assert.equal(getArrowAlias(keyEvent('KeyK', { altKey: true }), {}, false), 'Down')
    assert.equal(getArrowAlias(keyEvent('KeyJ', { altKey: true }), {}, false), 'Left')
    assert.equal(getArrowAlias(keyEvent('KeyL', { altKey: true }), {}, false), 'Right')
  })

  test('leaves the real arrow keys and unmodified keys alone', () => {
    assert.equal(getArrowAlias(keyEvent('ArrowUp'), {}, false), '')
    assert.equal(getArrowAlias(keyEvent('ArrowDown'), {}, false), '')
    assert.equal(getArrowAlias(keyEvent('KeyK'), {}, false), '')
  })

  test('does not match a different modifier combination', () => {
    assert.equal(
      getArrowAlias(keyEvent('KeyK', { ctrlKey: true }), {}, false),
      ''
    )
    assert.equal(
      getArrowAlias(keyEvent('KeyK', { altKey: true, shiftKey: true }), {}, false),
      ''
    )
  })

  test('honors a configured shortcut', () => {
    const config = {
      shortcuts: {
        app_arrowDown_shortcut: 'ctrl+j'
      }
    }
    assert.equal(
      getArrowAlias(keyEvent('KeyJ', { ctrlKey: true }), config, false),
      'Down'
    )
    assert.equal(
      getArrowAlias(keyEvent('KeyK', { altKey: true }), config, false),
      ''
    )
  })

  test('honors a mac-specific shortcut', () => {
    const config = {
      shortcuts: {
        app_arrowUp_shortcutMac: 'alt+u'
      }
    }
    assert.equal(
      getArrowAlias(keyEvent('KeyU', { altKey: true }), config, true),
      'Up'
    )
    assert.equal(
      getArrowAlias(keyEvent('KeyI', { altKey: true }), config, true),
      ''
    )
  })

  test('an explicitly empty shortcut disables the alias', () => {
    const config = {
      shortcuts: {
        app_arrowUp_shortcut: ''
      }
    }
    assert.equal(
      getArrowAlias(keyEvent('KeyI', { altKey: true }), config, false),
      ''
    )
  })
})
