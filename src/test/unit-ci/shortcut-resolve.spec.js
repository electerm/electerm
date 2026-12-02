const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let resolveShortcut

before(async () => {
  const mod = await import('../../client/components/shortcuts/shortcut-resolve.js')
  resolveShortcut = mod.resolveShortcut
})

describe('shortcut resolve', () => {
  test('uses the arrow alias defaults', () => {
    assert.equal(resolveShortcut('app_arrowUp', {}, false), 'alt+i')
    assert.equal(resolveShortcut('app_arrowDown', {}, false), 'alt+k')
    assert.equal(resolveShortcut('app_arrowLeft', {}, false), 'alt+j')
    assert.equal(resolveShortcut('app_arrowRight', {}, false), 'alt+l')
  })

  test('uses the configured value', () => {
    const config = {
      shortcuts: {
        app_arrowUp_shortcut: 'ctrl+j'
      }
    }
    assert.equal(resolveShortcut('app_arrowUp', config, false), 'ctrl+j')
  })

  test('uses the mac value', () => {
    const config = {
      shortcuts: {
        app_arrowUp_shortcutMac: 'alt+u'
      }
    }
    assert.equal(resolveShortcut('app_arrowUp', config, true), 'alt+u')
    assert.equal(resolveShortcut('app_arrowUp', config, false), 'alt+i')
  })

  test('an explicitly empty value disables the alias', () => {
    const config = {
      shortcuts: {
        app_arrowUp_shortcut: ''
      }
    }
    assert.equal(resolveShortcut('app_arrowUp', config, false), '')
  })

  test('falls back to an empty string for an unknown name', () => {
    assert.equal(resolveShortcut('not_a_shortcut', {}, false), '')
  })
})
