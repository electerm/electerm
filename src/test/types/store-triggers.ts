import { normalizeTrigger } from '../../client/store/trigger.ts'
import type { Trigger } from '../../client/store/init-state'
import { normalizeImportIds } from '../../client/common/validate-import-ids.ts'

const { store } = window
const draft = { id: 7, match: { value: 'ready' }, cooldownMs: '250' }
const imported = normalizeImportIds([draft], 'triggers').map(normalizeTrigger)
imported satisfies Trigger[]
store.setTriggers(imported) satisfies string[]
store.addTrigger({ ...draft, action: { type: 'notify' } })
store.editTrigger(7, { enabled: false })
store.delTrigger({ id: '7' })

store.updateTab('tab', { triggers: [draft], triggerOverrides: { 7: false } })
store.togglePredefinedTrigger(undefined, 7, true)
store.setSessionTriggers('tab', store.bookmarks[0].triggers || []) satisfies string[]
store.getSessionTriggers()[0].match?.value?.trim()
store.getEffectiveTriggers(store.currentTab)[0].cooldownMs.toFixed()
store.getEffectiveTriggers(null)[0].action.value.trim()
store.toggleTriggerSessionModal()
store.toggleTriggerSessionModal(false)

// @ts-expect-error A persisted rule requires all normalized fields.
store.setItems('triggers', [draft])
// @ts-expect-error The editor toggle requires a boolean.
store.togglePredefinedTrigger('tab', '7', 1)
// @ts-expect-error Session rules only support known modes.
store.setSessionTriggers('tab', [{ mode: 'daily' }])
// @ts-expect-error Actions use string payloads.
store.editTrigger(7, { action: { value: 1 } })
// @ts-expect-error Imported matches must use text or regex.
normalizeTrigger({ match: { type: 'wildcard' } })
