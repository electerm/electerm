import shortcutsDefaultsGen from './shortcuts-defaults.js'

// the defaults never change at runtime, and this is called from the global
// keydown handler, so keep one copy instead of rebuilding the array each time
const defaults = shortcutsDefaultsGen()

/**
 * Read a shortcut from the user config, falling back to its default.
 * Kept free of browser imports so it can be unit tested in node.
 */
export function resolveShortcut (name, config, isMac) {
  const def = defaults.find(d => d.name === name)
  const propName = isMac ? 'shortcutMac' : 'shortcut'
  const key = `${name}_${propName}`
  const configured = config && config.shortcuts && config.shortcuts[key]
  if (configured === undefined) {
    return def ? def[propName] || '' : ''
  }
  return configured
}
