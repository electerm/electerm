const { test } = require('node:test')
const assert = require('node:assert/strict')

test('UI theme readers keep the last value and ignore incomplete lines', async () => {
  const { getUiThemeConfig, convertTheme } = await import('../../client/common/ui-theme.ts')
  assert.equal(getUiThemeConfig().main, '#141314')
  assert.deepEqual(getUiThemeConfig('--main #444\n --text #bbb\n--main #fff\n--missing'), {
    main: '#fff', text: '#bbb'
  })
  const name = 'a'.repeat(60)
  assert.deepEqual(convertTheme('themeName=' + name + '\n main = #444 \nempty=\n=unused\nmain=#fff'), {
    name: name.slice(0, 50), themeConfig: { main: '#fff' }
  })
})

test('color contrast handles shorthand, the brightness threshold and missing values', async () => {
  const { default: isColorDark } = await import('../../client/common/is-color-dark.ts')
  const { getReverseColor } = await import('../../client/common/reverse-color.ts')
  assert.equal(isColorDark('#fff'), false)
  assert.equal(isColorDark('#7f7f7f'), true)
  assert.equal(isColorDark('#808080'), false)
  assert.equal(isColorDark('#000000ff'), true)
  assert.equal(isColorDark('#ffffff00'), false)
  assert.equal(isColorDark(undefined), true)
  assert.equal(getReverseColor('#fF01FF'), '#00fe00')
  assert.equal(getReverseColor('#fff'), '#0088cc')
})
