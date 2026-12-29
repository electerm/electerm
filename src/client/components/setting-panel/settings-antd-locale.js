import { use } from 'react'
import enUS from 'antd/es/locale/en_US'

// Load the active component locale with the settings tab. Cache its promise
// across renders so editing a field never reloads the locale.
const loaders = {
  ar_ar: () => import('antd/es/locale/ar_EG'),
  de_de: () => import('antd/es/locale/de_DE'),
  es_es: () => import('antd/es/locale/es_ES'),
  fr_fr: () => import('antd/es/locale/fr_FR'),
  hu_hu: () => import('antd/es/locale/hu_HU'),
  id_id: () => import('antd/es/locale/id_ID'),
  ja_jp: () => import('antd/es/locale/ja_JP'),
  ko_kr: () => import('antd/es/locale/ko_KR'),
  pl_pl: () => import('antd/es/locale/pl_PL'),
  pt_br: () => import('antd/es/locale/pt_BR'),
  ru_ru: () => import('antd/es/locale/ru_RU'),
  sv_se: () => import('antd/es/locale/sv_SE'),
  tr_tr: () => import('antd/es/locale/tr_TR'),
  uk_ua: () => import('antd/es/locale/uk_UA'),
  zh_cn: () => import('antd/es/locale/zh_CN'),
  zh_tw: () => import('antd/es/locale/zh_TW')
}
const packs = new Map()

export function useSettingsLocale (language) {
  if (!Object.hasOwn(loaders, language)) return enUS
  if (!packs.has(language)) packs.set(language, loaders[language]().catch(() => ({ default: enUS })))
  return use(packs.get(language)).default
}
