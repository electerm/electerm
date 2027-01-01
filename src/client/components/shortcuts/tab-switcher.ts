import type { ClientStore, StoreConfig } from '../../types/platform'
import { getShortcutByName } from './shortcut-utils.ts'
import { getKeyCombo, shortcutAlternatives, type ShortcutEvent } from './terminal-key-combo.ts'

const modifiers = ['ctrl', 'meta', 'alt', 'shift'] as const
type Modifier = typeof modifiers[number]
export type Direction = 1 | -1
type TabStore = Pick<ClientStore, 'tabs' | 'activeTabId' | 'layout' | '_config' | 'clickTab'>

interface Cycle {
  batch: number
  layout: TabStore['layout']
  ids: string[]
  selected: string
  groups: Modifier[][]
  disconnected?: boolean
}

function disconnected (tabs: TabStore['tabs'], id: string) {
  return tabs.find(tab => tab.id === id)?.status === 'error'
}

// The extra modifier on one direction can be released mid-cycle. For
// example, Alt+J and Ctrl+Alt+J share Alt even when starting in reverse.
function cycleModifierGroups (event: ShortcutEvent, direction: Direction, shortcuts: StoreConfig['shortcuts']) {
  const held = modifiers.filter(key => event[`${key}Key`])
  if (!held.length) return []
  const opposite = direction === 1 ? 'app_prevTab' : 'app_nextTab'
  const alternatives = shortcutAlternatives(getShortcutByName(opposite, shortcuts))
  // Prefer a matching key and keep alternative chords separate. An unrelated
  // Alt+Shift+J binding must not make Shift mandatory for Ctrl+Tab.
  const key = getKeyCombo(event).split('+').pop()
  const paired = alternatives.filter(combo => combo.endsWith('+' + key))
  const candidates = (paired.length ? paired : alternatives)
    .map(combo => combo.split('+').slice(0, -1).filter(Boolean))
  const isHeld = (key: string): key is Modifier => held.some(modifier => modifier === key)
  const ready = candidates.filter((group): group is Modifier[] => group.length > 0 && group.every(isHeld))
  if (ready.length) return ready
  const groups = candidates
    .map(group => group.filter(isHeld))
    .filter(group => group.length)
  return groups.length ? groups : [held]
}

// One history per split pane, local to this window. Only the final selection
// of a held shortcut becomes a visit, even though each step shows a live tab.
export class TabSwitcher {
  recent = new Map<number, string[]>()
  cycle: Cycle | null = null

  visit (batch: number, id: string) {
    const ids = this.recent.get(batch) || []
    if (ids[0] !== id) this.recent.set(batch, [id, ...ids.filter(other => other !== id)])
  }

  finish () {
    if (!this.cycle) return
    const { batch, selected } = this.cycle
    this.visit(batch, selected)
    this.cycle = null
  }

  keyUp (event: globalThis.KeyboardEvent) {
    if (this.cycle && !this.cycle.groups.some(group => group.every(key => event[`${key}Key`]))) this.finish()
  }

  // Observe activation from any source, including clicks, numbered shortcuts,
  // and sessions opened or replaced without going through clickTab.
  sync (store: TabStore) {
    const { tabs, activeTabId, layout } = store
    const enabled = store._config.tabSwitchingOrder === 'mru'
    const live = new Map(tabs.map(tab => [tab.id, tab.batch]))
    const batch = live.get(activeTabId)
    const cycle = this.cycle
    if (cycle) {
      if (live.get(cycle.selected) !== cycle.batch) {
        this.cycle = null
      } else if (!enabled || cycle.layout !== layout || cycle.selected !== activeTabId ||
        cycle.disconnected !== disconnected(tabs, activeTabId)) {
        this.finish()
      } else {
        cycle.ids = cycle.ids.filter(id => live.get(id) === batch)
      }
    }
    for (const [pane, ids] of this.recent) {
      this.recent.set(pane, ids.filter(id => live.get(id) === pane))
    }
    if (!this.cycle && batch !== undefined) this.visit(batch, activeTabId)
  }

  step (store: TabStore, direction: Direction, event: ShortcutEvent) {
    if (!this.cycle) {
      const { tabs, activeTabId, layout } = store
      const batch = tabs.find(tab => tab.id === activeTabId)?.batch
      if (batch === undefined) return
      // Restored tabs may never have been visited. Keep them reachable at
      // the end of the list in their original order.
      const ids = new Set([activeTabId, ...(this.recent.get(batch) || [])])
      for (const tab of tabs) {
        if (tab.batch === batch) ids.add(tab.id)
      }
      if (ids.size < 2) return
      const groups = cycleModifierGroups(event, direction, store._config.shortcuts)
      this.cycle = { batch, layout, ids: [...ids], selected: activeTabId, groups }
    }
    const cycle = this.cycle
    const { ids, selected, batch } = cycle
    cycle.selected = ids[(ids.indexOf(selected) + direction + ids.length) % ids.length]
    // A stopped session can keep its ID and focus. End the cycle on a
    // disconnect or reconnect, but allow stepping through already stopped tabs.
    cycle.disconnected = disconnected(store.tabs, cycle.selected)
    store.clickTab(cycle.selected, batch)
    if (!cycle.groups.length) this.finish()
  }
}
