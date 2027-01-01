import { use } from 'react'
import enUS from 'antd/es/locale/en_US'
import type { Locale } from 'antd/es/locale'
import type { defaultValidationMessages } from './page-settings'

// Like en_US, each bundled pack provides complete form validation templates.
type SettingsLocale = Locale & { Form: { defaultValidateMessages: typeof defaultValidationMessages } }
type LocalePack = Promise<{ default: Locale }>

// Load the active component locale with the settings tab. Cache its promise
// across renders so editing a field never reloads the locale.
const loaders: Record<string, () => LocalePack> = {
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
const packs = new Map<string, LocalePack>()

export function useSettingsLocale (language: string) {
  let pack = packs.get(language)
  if (!pack && Object.hasOwn(loaders, language)) {
    pack = loaders[language]().catch(() => ({ default: enUS }))
    packs.set(language, pack)
  }
  return (pack ? use(pack).default : enUS) as SettingsLocale
}
