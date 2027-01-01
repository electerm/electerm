import { aiConfigDefaults as defaults, isAIConfigMissing, type AIConfig, type AIConfigValues } from '../components/ai/ai-config-props.ts'
import uid from '../common/uid.ts'
import { safeGetItemJSON } from '../common/safe-local-storage.ts'
import { buildInitData } from '../common/init-data.ts'
import type { DataId } from '../common/bookmark-types'
import type { ClientStore, NewAIConfig, StoreConfig } from '../types/platform'
import type { StoreState } from './init-state'

type AIData = Pick<StoreState, 'aiConfigs' | 'aiChatHistory'>
type LegacyValues = { [K in keyof AIConfigValues]?: AIConfigValues[K] | null }
type LegacySettings = Partial<StoreConfig> & LegacyValues

const fields = Object.keys(defaults) as (keyof AIConfigValues)[]
const historyKey = 'ai_config_history'
const legacyTurn = (entry: AIData['aiChatHistory'][number]) => 'apiKeyAI' in entry || 'proxyAI' in entry

// Older versions also wrote the shipped defaults to general settings on a
// fresh install. Only an actual configuration should skip first-time setup.
function hasLegacyConfig (values: LegacyValues) {
  return fields.some(key => values[key] != null && values[key] !== defaults[key])
}

function configValues (values: LegacyValues, language: string | undefined) {
  const initial: NewAIConfig = { ...defaults, languageAI: language }
  if (values.baseURLAI && values.baseURLAI !== defaults.baseURLAI) initial.nameAI = ''
  fields.forEach(<K extends keyof AIConfigValues>(key: K) => {
    initial[key] = values[key] ?? initial[key]
  })
  return initial
}

function findOrAdd (configs: AIConfig[], values: LegacyValues, language: string | undefined) {
  const candidate = configValues(values, language)
  const existing = configs.find(conf => fields.every(key => conf[key] === candidate[key]))
  if (existing) return existing
  const record = { ...candidate, id: uid() }
  configs.push(record)
  return record
}

function migrateSettings (settings: LegacySettings, configs: AIConfig[], language: string | undefined, existing?: AIConfig): Partial<StoreConfig> {
  const clean = { ...settings }
  if (!clean.activeAIConfigId && hasLegacyConfig(clean)) {
    const profile = existing || findOrAdd(configs, clean, language)
    clean.activeAIConfigId = profile.id
  }
  for (const key of fields) delete clean[key]
  return clean
}

export default {
  newAIConfig (): NewAIConfig {
    return { ...defaults, languageAI: window.store.getLangName() }
  },

  aiConfigMissing () {
    return isAIConfigMissing(window.store.activeAIConfig)
  },

  applyAIConfig (id: DataId) {
    const { store } = window
    if (store.aiConfigs.some(conf => conf.id === id)) {
      store.setConfig({ activeAIConfigId: id })
    }
  },

  saveAIConfig (values: Partial<AIConfig>) {
    const { store } = window
    const record = { ...configValues(values, store.getLangName()), id: values.id || uid() }
    const first = !store.aiConfigs.length
    if (store.aiConfigs.some(conf => conf.id === record.id)) {
      store.editItem(record.id, record, 'aiConfigs')
    } else {
      store.addItem(record, 'aiConfigs')
    }
    if (first) store.applyAIConfig(record.id)
    return record
  },

  deleteAIConfig (id: DataId) {
    const { store } = window
    const wasActive = store.activeAIConfig?.id === id
    store.delItem({ id }, 'aiConfigs')
    if (wasActive) {
      store.setConfig({ activeAIConfigId: store.aiConfigs[0]?.id || '' })
    }
  },

  importLegacyAIConfig (settings: LegacySettings) {
    const { store } = window
    // Old sync files omitted credentials and several provider fields.
    // Reuse a local account only when the endpoint and supplied fields match.
    if (!settings.baseURLAI || !settings.modelAI) {
      return migrateSettings(settings, store.aiConfigs, store.getLangName())
    }
    const matches = store.aiConfigs.filter(conf =>
      fields.every(key => !(key in settings) || settings[key] === conf[key])
    )
    // Several local accounts can match a legacy sync file that omitted its
    // key. Prefer the active one, then the first match in the saved list.
    const existing = matches.find(conf => conf.id === store._config.activeAIConfigId) || matches[0]
    return migrateSettings(settings, store.aiConfigs, store.getLangName(), existing)
  },

  async migrateAIConfigs (ext: AIData): Promise<void> {
    const { store } = window
    const history = safeGetItemJSON(historyKey)
    if (window.et.isWebApp) return migrate(store, ext, history)
    if (!fields.some(key => key in store._config) && !Array.isArray(history) && !ext.aiChatHistory.some(legacyTurn)) return

    // Two windows may both have read the pre-migration snapshot. Serialize
    // the entire migration and check all its sources again inside the lock.
    return navigator.locks.request('electerm-migrate-ai-configs', async () => {
      const names = ['aiConfigs', 'aiChatHistory'] as const
      const [settings, payload] = await Promise.all([
        window.pre.runGlobalAsync('readProfile', 'config'),
        window.pre.runGlobalAsync('loadInitData', names)
      ])
      const latest = buildInitData(payload, names)
      if (!latest) throw new Error('Could not read saved AI configurations')
      Object.assign(ext, latest)
      // A peer may already have removed the old fields. Keep this window's
      // local connection settings while replacing the shared preferences.
      const config: LegacySettings = store.config
      for (const key of fields) delete config[key]
      delete config.activeAIConfigId
      store._config = { ...config, ...settings }
      return migrate(store, ext, safeGetItemJSON(historyKey))
    })
  }
}

async function migrate (store: ClientStore, ext: AIData, history: unknown) {
  const settings = store.config
  const language = store.getLangName()
  const configs = [...ext.aiConfigs]
  const clean = migrateSettings(settings, configs, language)
  if (Array.isArray(history)) {
    for (const entry of history as (LegacyValues | null)[]) {
      if (entry?.baseURLAI) findOrAdd(configs, entry, language)
    }
  }
  // The ordinary store watcher is asynchronous. Persist the new records
  // before removing either legacy source so a failed write can be retried.
  const added = configs.slice(ext.aiConfigs.length)
  if (added.length) {
    const rows = added.map(({ id, ...values }) => ({ _id: id, ...values }))
    const saved = await window.pre.runGlobalAsync('dbAction', 'aiConfigs', 'insert', rows)
    if (!saved) throw new Error('Could not migrate saved AI configurations')
  }
  ext.aiConfigs = configs
  if (fields.some(key => key in settings) || Array.isArray(history)) {
    clean.activeAIConfigId ||= configs[0]?.id || ''
    // Replace the snapshot: setConfig merges fields and would keep the legacy key.
    // Startup installs the normal config watcher after this save completes.
    store._config = clean
    await window.pre.runGlobalAsync('saveUserConfig', window.et.isWebApp ? store.config : { activeAIConfigId: clean.activeAIConfigId })
    if (Array.isArray(history)) window.localStorage.removeItem(historyKey)
  }

  // A historical turn used to keep its own copy of the key and proxy.
  // Replace the whole row so both database adapters drop the old fields.
  let changed = false
  for (const entry of ext.aiChatHistory) {
    if (!legacyTurn(entry)) continue
    const { id, apiKeyAI, proxyAI, ...turn } = entry
    const config = configs.find(conf =>
      conf.baseURLAI === turn.baseURLAI && conf.apiPathAI === turn.apiPathAI &&
      conf.modelAI === turn.modelAI && conf.apiKeyAI === (apiKeyAI || '') &&
      conf.proxyAI === (proxyAI || '')
    )
    if (config) turn.aiConfigId = config.id
    await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'update', { _id: id }, turn)
    delete entry.apiKeyAI
    delete entry.proxyAI
    Object.assign(entry, turn)
    changed = true
  }
  if (changed) {
    await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'compactDatafile')
  }
}
