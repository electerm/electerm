import { isMacJs } from '../../common/platform.js'
import shortcutsDefaultsGen from './shortcuts-defaults.js'
import { fromAccelerator } from './native-hotkey.js'
import { matchesShortcut, numberedTabCombos, shortcutAlternatives } from './terminal-key-combo.js'

export const shortcutPlatform = isMacJs ? 'shortcutMac' : 'shortcut'
export const shortcutDefinitions = shortcutsDefaultsGen()

export function getShortcutValue (definition, shortcuts) {
  const name = definition.name + '_' + shortcutPlatform
  if (definition.options) return shortcuts?.[name] ?? definition[shortcutPlatform]
  return (!definition.readonly && shortcuts?.[name]) || definition[shortcutPlatform]
}

// The writer has the live overrides. Supply the platform defaults and
// equivalent key combinations it needs to recheck the editor's selection.
export function shortcutChecks (patch) {
  const checks = []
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

export function isShortcutTaken (shortcut, layout, { bindingName, commandId, shortcuts } = {}) {
  const { config, quickCommands, tabs, bookmarks } = window.store
  const candidates = shortcutAlternatives(shortcut)
  if (!candidates.length) return false
  const overlaps = value => candidates.some(combo => matchesShortcut(combo, value))
  if (!window.et.isWebApp) {
    const nativeOverlap = accelerator => overlaps(fromAccelerator(accelerator, { layout }))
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
