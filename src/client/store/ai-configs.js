import { aiConfigDefaults as defaults, isAIConfigMissing } from '../components/ai/ai-config-props.js'
import uid from '../common/uid.js'
import { safeGetItemJSON } from '../common/safe-local-storage.js'
import { buildInitData } from '../common/init-data.js'

const fields = Object.keys(defaults)
const historyKey = 'ai_config_history'
const legacyTurn = entry => 'apiKeyAI' in entry || 'proxyAI' in entry

// Older versions also wrote the shipped defaults to general settings on a
// fresh install. Only an actual configuration should skip first-time setup.
export function hasLegacyConfig (values) {
  return fields.some(key => values[key] != null && values[key] !== defaults[key])
}

function configValues (values, language) {
  const initial = { ...defaults, languageAI: language }
  if (values.baseURLAI && values.baseURLAI !== defaults.baseURLAI) initial.nameAI = ''
  return Object.fromEntries(fields.map(key => [key, values[key] ?? initial[key]]))
}

function findOrAdd (configs, values, language) {
  const candidate = configValues(values, language)
  const existing = configs.find(conf => fields.every(key => conf[key] === candidate[key]))
  if (existing) return existing
  const record = { ...candidate, id: uid() }
  configs.push(record)
  return record
}

function migrateSettings (settings, configs, language, existing) {
  const clean = { ...settings }
  if (!clean.activeAIConfigId && hasLegacyConfig(clean)) {
    const profile = existing || findOrAdd(configs, clean, language)
    clean.activeAIConfigId = profile.id
  }
  for (const key of fields) delete clean[key]
  return clean
}

export default Store => {
  Store.prototype.newAIConfig = function () {
    return { ...defaults, languageAI: window.store.getLangName() }
  }

  Store.prototype.aiConfigMissing = function () {
    return isAIConfigMissing(window.store.activeAIConfig)
  }

  Store.prototype.applyAIConfig = function (id) {
    const { store } = window
    if (store.aiConfigs.some(conf => conf.id === id)) {
      store.setConfig({ activeAIConfigId: id })
    }
  }

  Store.prototype.saveAIConfig = function (values) {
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
  }

  Store.prototype.deleteAIConfig = function (id) {
    const { store } = window
    const wasActive = store.activeAIConfig?.id === id
    store.delItem({ id }, 'aiConfigs')
    if (wasActive) {
      store.setConfig({ activeAIConfigId: store.aiConfigs[0]?.id || '' })
    }
  }

  Store.prototype.importLegacyAIConfig = function (settings) {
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
  }

  Store.prototype.migrateAIConfigs = async function (ext) {
    const { store } = window
    const history = safeGetItemJSON(historyKey)
    if (window.et.isWebApp) return migrate(store, ext, history)
    if (!fields.some(key => key in store._config) && !Array.isArray(history) && !ext.aiChatHistory.some(legacyTurn)) return

    // Two windows may both have read the pre-migration snapshot. Serialize
    // the entire migration and check all its sources again inside the lock.
    return navigator.locks.request('electerm-migrate-ai-configs', async () => {
      const names = ['aiConfigs', 'aiChatHistory']
      const [settings, payload] = await Promise.all([
        window.pre.runGlobalAsync('readProfile', 'config'),
        window.pre.runGlobalAsync('loadInitData', names)
      ])
      const latest = buildInitData(payload, names)
      if (!latest) throw new Error('Could not read saved AI configurations')
      Object.assign(ext, latest)
      // A peer may already have removed the old fields. Keep this window's
      // local connection settings while replacing the shared preferences.
      const config = store.config
      for (const key of fields) delete config[key]
      delete config.activeAIConfigId
      store._config = { ...config, ...settings }
      return migrate(store, ext, safeGetItemJSON(historyKey))
    })
  }

  async function migrate (store, ext, history) {
    const settings = store.config
    const language = store.getLangName()
    const configs = [...ext.aiConfigs]
    const clean = migrateSettings(settings, configs, language)
    if (Array.isArray(history)) {
      for (const entry of history) {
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
}
