const { test } = require('node:test')
const assert = require('node:assert/strict')
const locales = require('@electerm/electerm-locales')

test('Remote combines reusable terms with existing labels and keeps limits out of translations', async t => {
  const { passwordLabel, hostActionLabel, hostStatusLabel, characterRange } = await import('../../client/components/electerm-remote/labels.js')
  const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1)
  const use = (language, terms) => {
    const { password, start, stop } = locales[language].lang
    const lang = { password, start, stop, ...terms }
    global.window = {
      initLanguage: language,
      getLang: () => lang,
      translate: key => capitalize(lang[key] || key),
      capitalizeFirstLetter: capitalize
    }
  }
  t.after(() => { delete global.window })

  use('zh_cn', {})
  assert.equal(passwordLabel('temporary'), 'Temporary password')
  assert.equal(hostActionLabel('start', 'sharing'), 'Start sharing')
  assert.equal(characterRange(12, 256), '12–256 characters')

  use('en_us', { static: 'static', sharing: 'sharing', listening: 'listening' })
  assert.equal(passwordLabel('static'), 'Static password')
  assert.equal(hostActionLabel('stop', 'sharing'), 'Stop sharing')
  assert.equal(hostActionLabel('stop', 'listening'), 'Stop listening')

  use('zh_cn', { static: '固定', characters: '个字符', listening: '监听', connecting: '正在连接' })
  assert.equal(passwordLabel('static'), '固定密码')
  assert.equal(characterRange(8, 32), '8–32 个字符')
  assert.equal(hostActionLabel('stop', 'listening'), '停止监听')
  assert.equal(hostStatusLabel('connecting'), '正在连接…')

  use('fr_fr', { temporary: 'temporaire', sharing: 'partage' })
  assert.equal(passwordLabel('temporary'), 'Mot de passe (Temporaire)')
  assert.equal(hostActionLabel('stop', 'sharing'), 'Partage · Arrêter')
})
