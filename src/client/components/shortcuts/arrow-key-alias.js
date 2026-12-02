import { getKeyCombo, matchesShortcut } from './terminal-key-combo.js'
import { resolveShortcut } from './shortcut-resolve.js'

export const arrowAliasNames = [
  ['app_arrowUp', 'Up'],
  ['app_arrowDown', 'Down'],
  ['app_arrowLeft', 'Left'],
  ['app_arrowRight', 'Right']
]

/**
 * Return the arrow direction an event is aliased to, or '' when it is not an
 * alias. Plain arrow keys return '' too - they keep working as they are.
 */
export function getArrowAlias (event, config, isMac) {
  const combo = getKeyCombo(event)
  if (!combo) {
    return ''
  }
  for (const [name, direction] of arrowAliasNames) {
    const shortcut = resolveShortcut(name, config, isMac)
    if (matchesShortcut(combo, shortcut)) {
      return direction
    }
  }
  return ''
}
