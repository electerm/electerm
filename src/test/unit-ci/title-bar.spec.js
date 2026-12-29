const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const { getTitleBarOptions, getOverlayColors } = require('../../app/lib/title-bar')
const { getStartupTheme, opaqueHex } = require('../../app/lib/startup-theme')
const dark = { main: '#121214', 'main-dark': '#000000', text: '#dddddd' }

const platforms = [true, false]
const modes = [true, false]

describe('title bar window options', () => {
  test('Windows always: native frame + window controls overlay', () => {
    // useSystemTitleBar is ignored on Windows: the frameless/transparent
    // alternative loses the resize border, shadow and Aero Snap
    const expected = {
      frame: true,
      transparent: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: '#000000',
        symbolColor: '#dddddd',
        height: 36
      }
    }
    for (const useSystemTitleBar of modes) {
      assert.deepEqual(getTitleBarOptions(useSystemTitleBar, true, dark), expected)
    }
  })

  test('electerm title bar off Windows: frameless and transparent', () => {
    assert.deepEqual(getTitleBarOptions(false, false), {
      frame: false,
      transparent: true,
      titleBarStyle: 'hidden'
    })
  })

  test('system title bar off Windows: real frame, native title bar', () => {
    assert.deepEqual(getTitleBarOptions(true, false), {
      frame: true,
      transparent: false,
      titleBarStyle: 'default'
    })
  })

  test('the overlay is set on every Windows window, and only there', () => {
    for (const useSystemTitleBar of modes) {
      for (const isWin of platforms) {
        const opts = getTitleBarOptions(useSystemTitleBar, isWin, dark)
        assert.equal('titleBarOverlay' in opts, isWin)
      }
    }
  })

  test('a transparent window is always frameless', () => {
    for (const useSystemTitleBar of modes) {
      for (const isWin of platforms) {
        const { frame, transparent } = getTitleBarOptions(useSystemTitleBar, isWin, dark)
        assert.equal(transparent, !frame)
      }
    }
  })

  test('light caption buttons match the tab bar on first paint', async () => {
    const colors = await getStartupTheme('defaultLight')
    const { titleBarOverlay } = getTitleBarOptions(true, true, colors)
    assert.equal(titleBarOverlay.color, '#cccccc')
    assert.equal(titleBarOverlay.symbolColor, '#555555')
  })

  test('native startup and opacity changes use the RGB channels of picker colors', () => {
    assert.equal(opaqueHex('#fffffffa'), '#ffffff')
    assert.equal(opaqueHex('#f0f0f0fa'), '#f0f0f0')
    assert.equal(opaqueHex('#abc8'), '#aabbcc')
    assert.equal(opaqueHex('#12345'), dark.main)
    assert.equal(opaqueHex('#ffffff; color: red', dark.text), dark.text)
  })

  test('converts imported CSS colors and rejects non-color values', () => {
    assert.equal(opaqueHex('rgb(237, 237, 237)'), '#ededed')
    assert.equal(opaqueHex('rgba(100% 50% 0% / .9)'), '#ff8000')
    assert.equal(opaqueHex('hsl(0, 0%, 95%)'), '#f2f2f2')
    assert.equal(opaqueHex('hsl(0deg 0% 95%)'), '#f2f2f2')
    assert.equal(opaqueHex('hsl(0.5turn 100% 50%)'), '#00ffff')
    assert.equal(opaqueHex('White'), '#ffffff')
    for (const value of ['notacolor', 'constructor', 'rgb(1)', 'var(--main)', 'rgb(1,2,3);color:red']) {
      assert.equal(opaqueHex(value, dark.text), dark.text)
    }
  })

  test('iTerm startup uses the final main color and falls back for a missing scheme', async () => {
    assert.deepEqual(await getStartupTheme('iterm#3024 Day'), {
      main: '#f7f7f7', 'main-dark': '#cccccc', text: '#555555'
    })
    assert.deepEqual(await getStartupTheme('iterm#missing'), dark)
  })

  test('startup colors match the built-in renderer themes', async () => {
    const { defaultTheme, defaultThemeLight } = await import('../../client/common/theme-defaults.js')
    for (const { id, uiThemeConfig } of [defaultTheme(), defaultThemeLight()]) {
      const { color, symbolColor } = getOverlayColors(uiThemeConfig)
      assert.deepEqual(await getStartupTheme(id), {
        main: uiThemeConfig.main, 'main-dark': color, text: symbolColor
      })
    }
    assert.deepEqual(await getStartupTheme(), dark)
  })
})
