const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const { getOverlayColors } = require('../../app/lib/title-bar')

describe('title bar overlay colors (Windows system title bar)', () => {
  test('keeps imported CSS colors consistent with the tab bar after startup', () => {
    const theme = { 'main-dark': 'rgb(237, 237, 237)', text: 'rgba(20, 19, 20, .8)' }
    assert.deepEqual(getOverlayColors(theme), { color: '#ededed', symbolColor: '#141314' })
  })

  test('uses the theme tab bar color and text color', () => {
    const theme = { 'main-dark': '#000', text: '#ddd' }
    assert.deepEqual(getOverlayColors(theme), { color: '#000000', symbolColor: '#dddddd' })
  })

  test('stays opaque regardless of theme alpha', () => {
    // the window cannot be see-through in WCO mode, so the overlay must not be
    assert.equal(getOverlayColors({ 'main-dark': '#1e1e1ecc', text: '#fff' }).color, '#1e1e1e')
  })

  test('falls back to defaults for missing or invalid theme colors', () => {
    assert.deepEqual(getOverlayColors({ 'main-dark': 'var(--x)' }), { color: '#000000', symbolColor: '#dddddd' })
    assert.deepEqual(getOverlayColors(), { color: '#000000', symbolColor: '#dddddd' })
  })

  test('a malformed CSS unit only affects its own color', () => {
    const theme = { 'main-dark': '#cccccc', text: 'hsl(90° 0% 50%)' }
    assert.deepEqual(getOverlayColors(theme), { color: '#cccccc', symbolColor: '#dddddd' })
  })
})
