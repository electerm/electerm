/**
 * Display strings a widget translates in its own package.json
 * (`electerm.i18n.<locale>`). English in the manifest is the base; the renderer
 * owns the current language (window.store.config.language) and applies the
 * right strings to the installed-widget list, its forms and the online list.
 *
 * Dependency-free on purpose: unit-ci loads client modules with ESM import, so
 * an extensionless relative import would fail there.
 */

import type { WidgetField } from './widget-form-memory-utils'

const LOCALE_RE = /^[a-z]{2}_[a-z]{2}$/
const TEXT_KEYS = ['name', 'description', 'submitLabel'] as const
const CONFIG_KEYS = ['label', 'description', 'placeholder'] as const

type WidgetText = Partial<Record<typeof TEXT_KEYS[number], string>>
type ConfigText = Partial<Record<typeof CONFIG_KEYS[number], string>>
type Dictionary<T> = Partial<Record<string, T>>

interface ConfigTranslation extends ConfigText {
  choices?: Dictionary<string>
}

interface WidgetTranslation extends WidgetText {
  configs?: Dictionary<ConfigTranslation>
}

type WidgetI18n = Dictionary<WidgetTranslation>

interface WidgetChoice {
  value: string
  label: string
}

interface WidgetConfig extends WidgetField, ConfigText {
  choices?: readonly WidgetChoice[]
}

interface WidgetInfo extends WidgetText {
  configs?: readonly WidgetConfig[]
  i18n?: WidgetI18n
}

// Localization can replace text literals. Preserve field-specific metadata,
// required properties and the positions of each config and choice.
type Translated<T> = string | Extract<T, undefined>
type LocalizedChoice<T> = {
  [K in keyof T]: K extends 'label' ? Translated<T[K]> : T[K]
}
type LocalizedChoices<T> = { [I in keyof T]: LocalizedChoice<T[I]> }

type LocalizedConfig<T> = {
  [K in keyof T]: K extends keyof ConfigText ? Translated<T[K]>
    : K extends 'choices' ? LocalizedChoices<T[K]> : T[K]
} & ConfigText
type LocalizedConfigs<T> = { [I in keyof T]: LocalizedConfig<T[I]> }

type LocalizedWidget<T> = {
  [K in keyof T]: K extends keyof WidgetText ? Translated<T[K]>
    : K extends 'configs' ? LocalizedConfigs<T[K]> : T[K]
} & WidgetText

interface RegistryText {
  name: string
  description: string
  i18n?: WidgetI18n
}

function isRecord (value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function clipped (value: unknown, max: number) {
  return typeof value === 'string' && value ? value.slice(0, max) : ''
}

export function normalizeLang (lang: unknown) {
  const value = typeof lang === 'string' ? lang.trim().toLowerCase().replace(/-/g, '_') : ''
  return LOCALE_RE.test(value) ? value : 'en_us'
}

export function currentLang () {
  return normalizeLang(
    (typeof window !== 'undefined' && window.store && window.store.config && window.store.config.language) ||
    'en_us'
  )
}

function textOf<K extends string, T extends string | undefined> (
  dict: Partial<Record<K, string>> | undefined, key: K, fallback: T
) {
  const value = dict && dict[key]
  return typeof value === 'string' && value ? value : fallback
}

/**
 * The registry is untrusted input: keep only the fields the host actually
 * renders, with the same limits the main process uses for local manifests.
 */
export function sanitizeWidgetI18n (value: unknown): WidgetI18n {
  if (!isRecord(value)) {
    return {}
  }
  const out: WidgetI18n = {}
  for (const lang of Object.keys(value)) {
    const raw = value[lang]
    if (!LOCALE_RE.test(lang) || !isRecord(raw)) {
      continue
    }
    const item: WidgetTranslation = {}
    for (const key of TEXT_KEYS) {
      const text = clipped(raw[key], key === 'description' ? 2000 : 300)
      if (text) {
        item[key] = text
      }
    }
    if (isRecord(raw.configs)) {
      const configs: Dictionary<ConfigTranslation> = {}
      for (const name of Object.keys(raw.configs)) {
        const conf = raw.configs[name]
        if (!isRecord(conf)) {
          continue
        }
        const patch: ConfigTranslation = {}
        for (const key of CONFIG_KEYS) {
          const text = clipped(conf[key], 2000)
          if (text) {
            patch[key] = text
          }
        }
        if (isRecord(conf.choices)) {
          const choices: Dictionary<string> = {}
          for (const val of Object.keys(conf.choices)) {
            const label = clipped(conf.choices[val], 200)
            if (label) {
              choices[val] = label
            }
          }
          if (Object.keys(choices).length) {
            patch.choices = choices
          }
        }
        if (Object.keys(patch).length) {
          configs[name] = patch
        }
      }
      if (Object.keys(configs).length) {
        item.configs = configs
      }
    }
    if (Object.keys(item).length) {
      out[lang] = item
    }
  }
  return out
}

function translationFor (i18n: WidgetI18n | undefined, lang: string) {
  if (!i18n || typeof i18n !== 'object') {
    return null
  }
  const item = i18n[normalizeLang(lang)]
  return item && typeof item === 'object' && !Array.isArray(item) ? item : null
}

/** A copy: mutating a widget returned by the host would mutate the store. */
export function localizeWidgetInfo<T extends WidgetInfo> (
  info: T, lang = currentLang()
): LocalizedWidget<T> {
  if (!info || typeof info !== 'object') {
    return info
  }
  const patch = translationFor(info.i18n, lang)
  if (!patch) {
    return info as LocalizedWidget<T>
  }
  const res = { ...info }
  for (const key of TEXT_KEYS) {
    res[key] = textOf(patch, key, info[key])
  }
  if (Array.isArray(info.configs) && patch.configs && typeof patch.configs === 'object') {
    res.configs = info.configs.map((config: WidgetConfig) => {
      const tr = patch.configs![config.name]
      if (!tr || typeof tr !== 'object') {
        return config
      }
      const next = { ...config }
      for (const key of CONFIG_KEYS) {
        next[key] = textOf(tr, key, config[key])
      }
      if (Array.isArray(config.choices) && tr.choices && typeof tr.choices === 'object') {
        next.choices = config.choices.map((choice: WidgetChoice) => ({
          ...choice,
          label: textOf(tr.choices, choice.value, choice.label)
        }))
      }
      return next
    })
  }
  return res as LocalizedWidget<T>
}

/** Registry rows only show name and description, not the config form. */
export function localizeRegistryWidget<T extends RegistryText> (
  record: T, lang = currentLang()
): Omit<T, 'name' | 'description'> & RegistryText {
  if (!record || typeof record !== 'object') {
    return record
  }
  const patch = translationFor(record.i18n, lang)
  if (!patch) {
    return record
  }
  return {
    ...record,
    name: textOf(patch, 'name', record.name),
    description: textOf(patch, 'description', record.description)
  }
}
