process.env.NODE_ENV = 'development'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { basename, dirname } = require('node:path')
const { langs, loadLocale, resolveLanguage } = require('../../app/lib/locales')

test('selects from metadata and keeps only the active dictionary loaded', () => {
  const folder = dirname(require.resolve('@electerm/electerm-locales'))
  const loader = require.cache[require.resolve('../../app/lib/locales')]
  const localeFiles = files => files
    .filter(file => dirname(file) === folder)
    .map(file => basename(file))
  function checkLoaded (expected) {
    assert.deepEqual(localeFiles(Object.keys(require.cache)), expected)
    assert.deepEqual(localeFiles(loader.children.map(child => child.filename)), expected)
  }

  assert.equal(resolveLanguage('fr_fr', 'zh-HK'), 'fr_fr')
  assert.equal(resolveLanguage('removed', 'zh-HK'), 'zh_tw')
  assert.equal(resolveLanguage(undefined, 'zh-Hans-HK'), 'zh_cn')
  assert.equal(resolveLanguage(undefined, 'C'), 'en_us')
  assert.deepEqual(langs.find(l => l.id === 'zh_tw'), { id: 'zh_tw', name: '繁體中文' })
  checkLoaded([])

  process.env.LC_ALL = 'zh_HK.UTF-8'
  const french = loadLocale('fr_fr')
  assert.ok(french.lang.settings)
  assert.equal(loadLocale('fr_fr').lang, french.lang)
  checkLoaded(['fr_fr.js'])

  const system = loadLocale()
  assert.equal(system.language, 'zh_tw')
  assert.equal(loadLocale('../index').lang, system.lang)
  checkLoaded(['zh_tw.js'])

  for (const { id } of langs) {
    assert.ok(loadLocale(id).lang.settings)
    checkLoaded([id + '.js'])
  }
})

test('the locale index matches the installed package in display order', () => {
  const index = require('../../build/bin/locale-index')
  assert.deepEqual(require('../../app/lib/locale-index.json'), index,
    'Run node src/build/bin/locale-index.js after updating @electerm/electerm-locales')
  assert.deepEqual(langs, index.map(({ id, name }) => ({ id, name })))
})
