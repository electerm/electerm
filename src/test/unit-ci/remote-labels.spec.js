const { test } = require('node:test')
const assert = require('node:assert/strict')
const locales = require('@electerm/electerm-locales')

test('Remote combines reusable terms with existing labels and keeps limits out of translations', async t => {
  const { passwordLabel, hostActionLabel, hostStatusLabel, characterRange } = await import('../../client/components/electerm-remote/labels.js')
  const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1)
  const use = language => {
    const { lang } = locales[language]
    global.window = {
      initLanguage: language,
      getLang: () => lang,
      translate: key => capitalize(lang[key] || key)
    }
  }
  t.after(() => { delete global.window })

  use('en_us')
  assert.equal(passwordLabel('temporary'), 'Temporary password')
  assert.equal(hostActionLabel('start', 'sharing'), 'Start sharing')
  assert.equal(characterRange(12, 256), '12–256 characters')

  assert.equal(passwordLabel('static'), 'Static password')
  assert.equal(hostActionLabel('stop', 'sharing'), 'Stop sharing')
  assert.equal(hostActionLabel('stop', 'listening'), 'Stop listening')

  use('zh_cn')
  assert.equal(passwordLabel('static'), '固定密码')
  assert.equal(characterRange(8, 32), '8–32 个字符')
  assert.equal(hostActionLabel('stop', 'listening'), '停止监听')
  assert.equal(hostStatusLabel('connecting'), '正在连接…')
  assert.equal(hostStatusLabel('listening'), '等待连接')
  assert.equal(hostStatusLabel('connected'), '正在共享桌面')
  assert.equal(hostStatusLabel('error'), '无法启动')

  use('fr_fr')
  assert.equal(passwordLabel('temporary'), 'Mot de passe (Temporaire)')
  assert.equal(hostActionLabel('stop', 'sharing'), 'Partage · Arrêter')
})

test('Hide IP masks Remote endpoints and addresses in titles and errors', async () => {
  const { maskIPv4 } = await import('../../client/common/is-ip.js')
  assert.equal(maskIPv4('Office_192.168.1.20_backup'), 'Office_192.168.*.*_backup')
  assert.equal(maskIPv4('PC10.0.1.2A / 172.16.2.3B'), 'PC10.0.*.*A / 172.16.*.*B')
  assert.equal(maskIPv4('1234.12.3.4 / 1.2.3.4567'), '1234.12.3.4 / 1.2.3.4567')
  assert.equal(maskIPv4('connect ECONNREFUSED 192.168.1.20:7443'), 'connect ECONNREFUSED 192.168.*.*:7443')
  assert.equal(maskIPv4('listen EADDRINUSE 10.0.1.2:7443'), 'listen EADDRINUSE 10.0.*.*:7443')
  assert.equal(maskIPv4('Connection ended.'), 'Connection ended.')
  assert.equal(maskIPv4(undefined), undefined)
})
