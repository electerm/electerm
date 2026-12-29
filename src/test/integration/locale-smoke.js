// Run in a fresh Electron process: electron src/test/integration/locale-smoke.js
const assert = require('assert').strict
const { app } = require('electron')

process.env.NODE_ENV = 'development'
const { getOsLocale, resolveLanguage, loadLocale } = require('../../app/lib/locales')
const { serverEnv } = require('../../app/server/child-process')

app.whenReady().then(() => {
  Object.assign(process.env, {
    LC_ALL: 'fr_FR.UTF-8',
    LC_MESSAGES: 'de_DE',
    LANG: 'zh_CN.UTF-8',
    LANGUAGE: 'ja_JP:en_US'
  })
  for (const [key, expected] of [
    ['LC_ALL', 'fr-FR'],
    ['LC_MESSAGES', 'de-DE'],
    ['LANG', 'zh-CN'],
    ['LANGUAGE', 'ja-JP']
  ]) {
    assert.equal(getOsLocale(), expected)
    delete process.env[key]
  }

  const native = app.getSystemLocale()
  const sysLocale = getOsLocale()
  assert.ok(native)
  assert.equal(sysLocale, native)
  assert.equal(resolveLanguage('en_us', sysLocale), 'en_us')
  assert.equal(loadLocale().language, resolveLanguage(undefined, native))
  for (const [tag, expected] of [
    ['de-ES', 'de_de'],
    ['nl-FR', 'en_us'],
    ['zh-Hant', 'zh_tw'],
    ['zh-Hans-CN', 'zh_cn'],
    ['zh_HK', 'zh_tw']
  ]) {
    assert.equal(resolveLanguage(undefined, tag), expected)
  }
  if (process.platform === 'darwin') {
    assert.equal(serverEnv({}, {}, 'fr-FI').LANG, 'en_US.UTF-8')
    assert.equal(serverEnv({}, {}, 'fr-FR').LANG, 'fr_FR.UTF-8')
  }
  const { LANG } = serverEnv({}, process.env, sysLocale)
  if (native === 'en-US@posix') assert.equal(LANG, 'C.UTF-8')
  console.log(`${process.platform} Electron ${process.versions.electron}: overrides passed, native locale ${native}, backend LANG ${LANG}`)
  app.quit()
}).catch(err => {
  console.error(err)
  app.exit(1)
})
