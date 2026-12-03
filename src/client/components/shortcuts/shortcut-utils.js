import { isMacJs } from '../../common/platform.js'
import shortcutsDefaultsGen from './shortcuts-defaults.js'
import { matchesShortcut } from './terminal-key-combo.js'

export const shortcutPlatform = isMacJs ? 'shortcutMac' : 'shortcut'
export const shortcutDefinitions = shortcutsDefaultsGen()

export function getShortcutValue (definition, shortcuts) {
  const name = definition.name + '_' + shortcutPlatform
  return (!definition.readonly && shortcuts?.[name]) || definition[shortcutPlatform]
}

export function isShortcutTaken (combo, { bindingName, commandId } = {}) {
  const { config, quickCommands } = window.store
  return shortcutDefinitions.some(definition =>
    definition.name + '_' + shortcutPlatform !== bindingName &&
    matchesShortcut(combo, getShortcutValue(definition, config.shortcuts))
  ) || quickCommands.some(command =>
    (!commandId || command.id !== commandId) && matchesShortcut(combo, command.shortcut)
  )
}
