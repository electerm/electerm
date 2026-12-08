/**
 * multi language support
 */

const { isDev, defaultLang } = require('../common/runtime-constants')
const { resolve } = require('path')

// Fallback labels until the published language pack includes loginScriptPassword.
const scriptPasswordLabels = {
  ar_ar: 'كلمة مرور السكربت',
  de_de: 'Skriptpasswort',
  en_us: 'Script password',
  es_es: 'Contraseña del script',
  fr_fr: 'Mot de passe du script',
  hu_hu: 'A szkript jelszava',
  id_id: 'Kata sandi skrip',
  ja_jp: 'スクリプトのパスワード',
  ko_kr: '스크립트 비밀번호',
  pl_pl: 'Hasło skryptu',
  pt_br: 'Senha do script',
  ru_ru: 'Пароль скрипта',
  tr_tr: 'Betik parolası',
  uk_ua: 'Пароль сценарію',
  zh_cn: '脚本所需密码',
  zh_tw: '腳本所需密碼'
}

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
      const id = fileName.replace('.js', '')
      return {
        path: filePath,
        id,
        name: lang.name,
        reg: lang.match,
        lang: {
          ...lang.lang,
          loginScriptPassword: lang.lang.loginScriptPassword || scriptPasswordLabels[id] || scriptPasswordLabels[defaultLang]
        }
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
