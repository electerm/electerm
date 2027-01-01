/**
 * declarative auto triggers (ZocRespond style) related functions
 * global triggers live in store.triggers (persisted via db watch),
 * bookmark triggers live on bookmark/tab `triggers` field
 */

import { settingMap } from '../common/constants/settings.ts'
import { getTerminalRef } from '../components/common/ref'
import { validateTriggers } from '../components/terminal/automation/trigger-engine.ts'
import type { DataId, Identified } from '../common/bookmark-types'
import type { StoreTab, Trigger } from './init-state'

// Bookmark JSON can contain sparse rules. The editor and imports can also
// supply a cooldown as text before the rule is normalized.
export interface TriggerInput extends Partial<Omit<Trigger, 'match' | 'action' | 'cooldownMs'>> {
  match?: Partial<Trigger['match']>
  action?: Partial<Trigger['action']>
  cooldownMs?: number | string | null
}

type TriggerTab = Pick<StoreTab, 'triggerOverrides' | 'triggers'>
const terminalRef: (id: string) => { refreshTriggers?(): void } | undefined = getTerminalRef

export function normalizeTrigger (t: TriggerInput = {}): Trigger {
  const mode = t.mode
  const cooldownMs = Number(t.cooldownMs)
  return {
    id: t.id || '',
    name: t.name || '',
    enabled: t.enabled !== false,
    match: {
      type: t.match?.type === 'regex' ? 'regex' : 'text',
      value: t.match?.value || '',
      caseSensitive: !!t.match?.caseSensitive
    },
    action: {
      type: t.action?.type === 'notify' ? 'notify' : 'send',
      value: t.action?.value || ''
    },
    sendEnter: t.sendEnter !== false,
    mode: mode === 'repeat' || mode === 'once' ? mode : 'cooldown',
    cooldownMs: Number.isFinite(cooldownMs) ? cooldownMs : 500
  }
}

export default {
  addTrigger (trigger: TriggerInput) {
    window.store.addItem(normalizeTrigger(trigger), settingMap.triggers)
    window.store.refreshAllTriggers()
  },

  editTrigger (id: DataId, update: TriggerInput) {
    window.store.editItem(id, normalizeTrigger({ ...window.store.triggers.find(t => t.id === id), ...update }), settingMap.triggers)
    window.store.refreshAllTriggers()
  },

  delTrigger ({ id }: Identified) {
    window.store.delItem({ id }, settingMap.triggers)
    window.store.refreshAllTriggers()
  },

  setTriggers (list: readonly TriggerInput[] | null): string[] {
    const arr = (list || []).map(normalizeTrigger)
    const errors = validateTriggers(arr)
    if (errors.length) {
      return errors
    }
    window.store.setItems(settingMap.triggers, arr)
    window.store.refreshAllTriggers()
    return []
  },

  // effective triggers for a tab: predefined (global) triggers resolved with
  // per-session on/off overrides + tab session/bookmark triggers.
  // Only predefined triggers persist (db, synced); bookmark triggers stay on
  // the bookmark record; session temp rules live on the in-memory tab only.
  getEffectiveTriggers (tab?: TriggerTab | null): Trigger[] {
    const overrides = (tab && tab.triggerOverrides) || {}
    const globals = (window.store.triggers || [])
      .filter(t => t && t.match && t.match.value)
      .map(t => {
        const on = t.id in overrides ? overrides[t.id] : t.enabled !== false
        return normalizeTrigger({ ...t, enabled: on })
      })
    const session = (tab && tab.triggers) || []
    return [...globals, ...session.map(normalizeTrigger)]
      .filter(t => t.enabled !== false && t.match.value)
  },

  // per-session on/off for a predefined trigger (memory only, not persisted)
  togglePredefinedTrigger (tabId: string | null | undefined, triggerId: DataId, enabled: boolean) {
    const id = tabId || window.store.activeTabId
    const tab = window.store.tabs.find(t => t.id === id)
    if (!tab) {
      return
    }
    const overrides = { ...(tab.triggerOverrides || {}) }
    overrides[triggerId] = !!enabled
    window.store.updateTab(id, { triggerOverrides: overrides })
    terminalRef(id)?.refreshTriggers?.()
  },

  getSessionTriggers (tabId?: string | null): TriggerInput[] {
    const tab = window.store.tabs.find(t => t.id === (tabId || window.store.activeTabId))
    return (tab && tab.triggers) || []
  },

  setSessionTriggers (tabId: string | null | undefined, list: readonly TriggerInput[] | null): string[] {
    const id = tabId || window.store.activeTabId
    const arr = (list || []).map(normalizeTrigger)
    const errors = validateTriggers(arr.filter(t => t.match.value || t.name))
    if (errors.length) {
      return errors
    }
    window.store.updateTab(id, { triggers: arr })
    terminalRef(id)?.refreshTriggers?.()
    return []
  },

  refreshAllTriggers () {
    for (const tab of window.store.tabs || []) {
      try {
        terminalRef(tab.id)?.refreshTriggers?.()
      } catch (e) {
        console.debug(e)
      }
    }
  },

  toggleTriggerSessionModal (open: boolean | null = null) {
    window.store.triggerSessionOpen = open == null ? !window.store.triggerSessionOpen : !!open
  }
}
