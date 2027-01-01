import { getAIHistoryConfig, isAIConfigMissing, type AIConfig } from '../../client/components/ai/ai-config-props.ts'
import { findAIPreset, getAIModelOptions, getAIPresets, requiresAIKey } from '../../client/components/ai/ai-presets.ts'
import getBrand from '../../client/components/ai/get-brand.ts'
import type { DataId } from '../../client/common/bookmark-types'

const { store } = window
const draft = store.newAIConfig()
draft.contextLengthAI = 8192
draft.languageAI?.trim()
const saved = store.saveAIConfig({ ...draft, id: 42 })
saved.id satisfies DataId
saved.modelAI.trim()
store.applyAIConfig(saved.id)
store.deleteAIConfig('42')
store.migrateAIConfigs({ aiConfigs: [{ id: 42 }], aiChatHistory: [] }) satisfies Promise<void>
store.activeAIConfig satisfies AIConfig | undefined
isAIConfigMissing(store.activeAIConfig) satisfies boolean
getBrand(store.activeAIConfig?.baseURLAI).brand?.trim()
const metadata = getAIHistoryConfig(store.activeAIConfig)
metadata.aiConfigId satisfies DataId | undefined
// @ts-expect-error Transcript metadata must never carry provider credentials.
metadata.apiKeyAI satisfies unknown
// @ts-expect-error Imported accounts still need an ID.
store.addItem({ modelAI: 'model' }, 'aiConfigs')
// @ts-expect-error The form accepts numeric context limits or null.
store.saveAIConfig({ contextLengthAI: '8192' })
// @ts-expect-error Activation takes an ID, not a record.
store.applyAIConfig(saved)

const settings = store.importLegacyAIConfig({ baseURLAI: 'https://example.org', apiKeyAI: null, fontSize: 15 })
settings.activeAIConfigId satisfies DataId | undefined
// @ts-expect-error The old provider fields are removed from general settings.
settings.apiKeyAI satisfies unknown
const preset = findAIPreset(saved.baseURLAI, getAIPresets())
preset?.modelAI.trim()
requiresAIKey(saved.baseURLAI, { baseURLAI: saved.baseURLAI, requiresApiKey: true })
getAIModelOptions(saved.baseURLAI, { modelAIs: ['custom', { value: 'model' }] }, ['cached'])[0].value.trim()
// @ts-expect-error The provider may only suggest text model IDs.
getAIModelOptions(saved.baseURLAI, { modelAIs: [{ value: 42 }] })
