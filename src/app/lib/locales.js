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

function findLang (langs, la) {
  let res = false
  for (const l of langs) {
    res = new RegExp(l.reg).test(la)
    if (res) {
      res = l.id
      break
    }
  }
  return res
}

const getLang = (config, sysLocale, langs) => {
  if (config.language) {
    return config.language
  }
  let l = sysLocale
  l = l ? l.toLowerCase().replace('-', '_') : defaultLang
  return findLang(langs, l) || defaultLang
}

exports.getLang = getLang
exports.loadLocales = loadLocales
