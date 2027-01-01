import { isMacJs } from '../../common/platform.ts'
import type { DataId } from '../../common/bookmark-types'
import type { StoreConfig } from '../../types/platform'
import type { ProfileConfigChange } from '../../types/profile-sync'
import shortcutsDefaultsGen, { type ShortcutDefinition, type ShortcutName } from './shortcuts-defaults.ts'
import { fromAccelerator, type KeyLayout } from './native-hotkey.ts'
import { matchesShortcut, numberedTabCombos, shortcutAlternatives } from './terminal-key-combo.ts'

export const shortcutPlatform = isMacJs ? 'shortcutMac' : 'shortcut'
export const shortcutDefinitions: ShortcutDefinition[] = shortcutsDefaultsGen()

export function getShortcutValue (definition: ShortcutDefinition, shortcuts: StoreConfig['shortcuts']) {
  const name = definition.name + '_' + shortcutPlatform
  if (definition.options) return shortcuts?.[name] ?? definition[shortcutPlatform]
  return (!definition.readonly && shortcuts?.[name]) || definition[shortcutPlatform]
}

export function getShortcutByName (name: ShortcutName, shortcuts: StoreConfig['shortcuts']) {
  const definition = shortcutDefinitions.find(d => d.name === name)
  return definition ? getShortcutValue(definition, shortcuts) : ''
}

// The writer has the live overrides. Supply the platform defaults and
// equivalent key combinations it needs to recheck the editor's selection.
export function shortcutChecks (patch: NonNullable<StoreConfig['shortcuts']>) {
  const checks: NonNullable<ProfileConfigChange['shortcutChecks']> = []
  for (const [binding, value] of Object.entries(patch)) {
    if (!value || !binding.endsWith('_' + shortcutPlatform)) continue
    const keys = [...shortcutAlternatives(value)]
    const defaults = shortcutDefinitions
      .filter(def => keys.some(key => matchesShortcut(key, def[shortcutPlatform])))
      .map(def => def.name + '_' + shortcutPlatform)
    for (const [range, combos] of numberedTabCombos) {
      if (combos.some(key => keys.includes(key))) keys.push(range)
    }
    checks.push({ binding, keys, defaults })
  }
  return checks
}

interface ConflictOptions {
  bindingName?: string
  commandId?: DataId
  shortcuts?: StoreConfig['shortcuts']
}

export function isShortcutTaken (shortcut: string, layout: KeyLayout, { bindingName, commandId, shortcuts }: ConflictOptions = {}) {
  const { config, quickCommands, tabs, bookmarks } = window.store
  const candidates = shortcutAlternatives(shortcut)
  if (!candidates.length) return false
  const overlaps = (value?: string) => candidates.some(combo => matchesShortcut(combo, value))
  if (!window.et.isWebApp) {
    const nativeOverlap = (accelerator?: string) => overlaps(fromAccelerator(accelerator, { layout }))
    if (bindingName !== 'hotkey' && nativeOverlap(config.hotkey)) return true
    if (window.et.menuAccelerators?.some(nativeOverlap)) return true
  }
  return shortcutDefinitions.some(definition =>
    definition.name + '_' + shortcutPlatform !== bindingName &&
    overlaps(getShortcutValue(definition, shortcuts || config.shortcuts))
  ) || quickCommands.some(command =>
    (!commandId || command.id !== commandId) && overlaps(command.shortcut)
  ) || [...tabs, ...bookmarks].some(item =>
    item.quickCommands?.some(command => overlaps(command.shortcut))
  )
}
