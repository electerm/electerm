/**
 * multi language support
 */

const { defaultLang } = require('../common/runtime-constants')
const index = require('@electerm/electerm-locales/locale-index.json')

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

function resolveLanguage (language, sysLocale) {
  // Only package IDs may reach the dynamic require, including on IPC requests.
  if (index.some(item => item.id === language)) return language
  let locale
  try {
    const tag = sysLocale ?? getOsLocale()
    locale = new Intl.Locale(tag.split('@')[0].replace(/_/g, '-'))
  } catch {
    return defaultLang
  }
  let candidates = index.filter(({ id }) => id.split('_')[0] === locale.language)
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
  return (candidates.find(l => new RegExp(l.match).test(tag)) || candidates[0])?.id || defaultLang
}

let activeFile

function loadLocale (requested) {
  const language = resolveLanguage(requested)
  const file = require.resolve('@electerm/electerm-locales/cjs/' + language)
  const { lang } = require(file)
  if (activeFile && activeFile !== file) {
    // A renderer reload leaves the main process running. CommonJS keeps
    // references in both the module cache and the importing module's children.
    const previous = module.children.indexOf(require.cache[activeFile])
    if (previous !== -1) module.children.splice(previous, 1)
    delete require.cache[activeFile]
  }
  activeFile = file
  return { language, lang }
}

exports.getOsLocale = getOsLocale
exports.resolveLanguage = resolveLanguage
exports.loadLocale = loadLocale
exports.langs = index.map(({ id, name }) => ({ id, name }))
