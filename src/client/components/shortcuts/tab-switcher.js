import { getShortcutValue, shortcutDefinitions } from './shortcut-utils.js'
import { shortcutAlternatives } from './terminal-key-combo.js'

// The extra modifier on one direction can be released mid-cycle. For
// example, Alt+J and Ctrl+Alt+J share Alt even when starting in reverse.
function cycleModifiers (event, direction, shortcuts) {
  const held = ['ctrl', 'meta', 'alt', 'shift'].filter(key => event[key + 'Key'])
  const opposite = direction === 1 ? 'app_prevTab' : 'app_nextTab'
  const definition = shortcutDefinitions.find(d => d.name === opposite)
  const alternatives = shortcutAlternatives(getShortcutValue(definition, shortcuts))
  const shared = held.filter(key => alternatives.some(combo => combo.split('+').includes(key)))
  return shared.length ? shared : held
}

// One history per split pane, local to this window. Only the final selection
// of a held shortcut becomes a visit, even though each step shows a live tab.
export class TabSwitcher {
  recent = new Map()
  cycle = null

  visit (batch, id) {
    const ids = this.recent.get(batch) || []
    if (ids[0] !== id) this.recent.set(batch, [id, ...ids.filter(other => other !== id)])
  }

  finish () {
    if (!this.cycle) return
    const { batch, selected } = this.cycle
    this.visit(batch, selected)
    this.cycle = null
  }

  keyUp (event) {
    if (this.cycle?.modifiers.some(key => !event[key + 'Key'])) this.finish()
  }

  // Observe activation from any source, including clicks, numbered shortcuts,
  // and sessions opened or replaced without going through clickTab.
  sync (store) {
    const { tabs, activeTabId, layout } = store
    const enabled = store._config.tabSwitchingOrder === 'mru'
    const live = new Map(tabs.map(tab => [tab.id, tab.batch]))
    const batch = live.get(activeTabId)
    const cycle = this.cycle
    if (cycle) {
      if (live.get(cycle.selected) !== cycle.batch) {
        this.cycle = null
      } else if (!enabled || cycle.layout !== layout || cycle.selected !== activeTabId) {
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

  step (store, direction, event) {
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
      const modifiers = cycleModifiers(event, direction, store._config.shortcuts)
      this.cycle = { batch, layout, ids: [...ids], selected: activeTabId, modifiers }
    }
    const cycle = this.cycle
    const { ids, selected, batch } = cycle
    cycle.selected = ids[(ids.indexOf(selected) + direction + ids.length) % ids.length]
    store.clickTab(cycle.selected, batch)
    if (!cycle.modifiers.length) this.finish()
  }
}
