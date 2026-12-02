/**
 * multi language support
 */

const { isDev, defaultLang } = require('../common/runtime-constants')
const { resolve } = require('path')

function getOsLocale () {
  const { LC_ALL, LC_MESSAGES, LANG, LANGUAGE } = process.env
  const override = LC_ALL || LC_MESSAGES || LANG || LANGUAGE
  if (override) {
    // Strip the encoding or LANGUAGE fallback list before matching a locale.
    return (override.split(/[.:]/, 1)[0] || 'en_US').replace(/_/g, '-')
  }
  try {
    return require('electron').app.getSystemLocale() || defaultLang
  } catch {
    return defaultLang
  }
}

async function loadLocales () {
  const sysLocale = getOsLocale()
  const path = (isDev
    ? '../../'
    : '') +
    '../node_modules/@electerm/electerm-locales/dist/cjs'
  const localeFolder = resolve(__dirname, path)
  // languages array
  const langs = require(resolve(localeFolder, 'list.json'))
    .map(fileName => {
      const filePath = resolve(localeFolder, fileName)
      const lang = require(filePath)
      return {
        path: filePath,
        id: fileName.replace('.js', ''),
        name: lang.name,
        reg: lang.match,
        lang: lang.lang
      }
    })
  const langMap = langs.reduce((prev, l) => {
    prev[l.id] = l
    return prev
  }, {})
  return {
    langs,
    langMap,
    sysLocale
  }
}

const getLang = (config, sysLocale, langs) => {
  if (config.language) {
    return config.language
  }
  let locale
  try {
    locale = new Intl.Locale(sysLocale.split('@')[0].replace(/_/g, '-'))
  } catch {
    return defaultLang
  }
  let candidates = langs.filter(({ id }) => id.split('_')[0] === locale.language)
  if (locale.script) {
    // The explicit script distinguishes translations such as zh-Hant and zh-Hans.
    const sameScript = candidates.filter(({ id }) =>
      new Intl.Locale(id.replace(/_/g, '-')).maximize().script === locale.script
    )
    if (sameScript.length) {
      candidates = sameScript
    }
  }
  const tag = [locale.language, locale.region].filter(Boolean).join('-').toLowerCase()
  return (candidates.find(l => new RegExp(l.reg).test(tag)) || candidates[0])?.id || defaultLang
}

exports.getLang = getLang
exports.loadLocales = loadLocales
