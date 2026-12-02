// Run in a fresh Electron process: electron src/test/integration/locale-smoke.js
const assert = require('assert').strict
const { app } = require('electron')

process.env.NODE_ENV = 'development'
const { loadLocales, getLang } = require('../../app/lib/locales')
const { serverEnv } = require('../../app/server/child-process')

app.whenReady().then(async () => {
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
    const { sysLocale } = await loadLocales()
    assert.equal(sysLocale, expected)
    delete process.env[key]
  }

  const native = app.getSystemLocale()
  const { langs, sysLocale } = await loadLocales()
  assert.ok(native)
  assert.equal(sysLocale, native)
  assert.equal(getLang({ language: 'en_us' }, sysLocale, langs), 'en_us')
  const { LANG } = serverEnv({}, process.env, sysLocale)
  if (native === 'en-US@posix') assert.equal(LANG, 'C.UTF-8')
  console.log(`${process.platform} Electron ${process.versions.electron}: overrides passed, native locale ${native}, backend LANG ${LANG}`)
  app.quit()
}).catch(err => {
  console.error(err)
  app.exit(1)
})
