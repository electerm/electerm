// Only these three colors are needed before the renderer loads. Keep the
// built-ins in sync with client/common/theme-defaults.js (covered by tests).
const dark = { main: '#121214', 'main-dark': '#000000', text: '#dddddd' }
const light = { main: '#ededed', 'main-dark': '#cccccc', text: '#555555' }

// The picker can save CSS #RGBA or #RRGGBBAA. Electron reads eight digits
// as ARGB, so leave alpha to the renderer and use opaque RGB underneath it.
function opaqueHex (color, fallback = dark.main) {
  if (typeof color !== 'string' || color.length > 64) return fallback
  color = color.trim().toLowerCase()
  if (/^#[a-f0-9]{6}([a-f0-9]{2})?$/.test(color)) return color.slice(0, 7)
  if (/^#[a-f0-9]{3,4}$/.test(color)) return color.slice(0, 4).replace(/[a-f0-9]/g, '$&$&')
  // Imported themes may use CSS names, RGB or HSL with angle units.
  // Keep the parser off the normal hex-only startup path.
  const { formatHex } = require('culori')
  try {
    const hex = formatHex(color)
    return /^#[a-f0-9]{6}$/.test(hex) ? hex : fallback
  } catch {
    // Malformed CSS units can throw. Keep the other palette entries intact.
    return fallback
  }
}

exports.opaqueHex = opaqueHex

async function readPalette (id) {
  if (id.startsWith('iterm#')) {
    const { listItermThemes } = require('./iterm-theme')
    const theme = (await listItermThemes()).find(item => {
      // The 1.x package shipped raw strings, 2.x supplies { name, text }.
      const name = typeof item === 'string' ? item.match(/^themeName=(.+)$/m)?.[1] : item.name
      return 'iterm#' + name === id
    })
    // A scheme can override main later in the file, just like convertTheme.
    return Object.fromEntries((theme?.text ?? theme ?? '').split('\n').map(line =>
      line.split('=').map(part => part.trim())
    ))
  }
  const { dbAction } = require('./db')
  const theme = await dbAction('terminalThemes', 'findOne', { _id: id })
  return theme?.uiThemeConfig
}

exports.getStartupTheme = async function (id) {
  if (!id || id === 'default' || typeof id !== 'string') return dark
  if (id === 'defaultLight') return light
  try {
    const palette = await readPalette(id)
    // The result goes into both BrowserWindow options and the loading page.
    // Never pass arbitrary theme properties or CSS through to either.
    return {
      main: opaqueHex(palette?.main, dark.main),
      'main-dark': opaqueHex(palette?.['main-dark'], dark['main-dark']),
      text: opaqueHex(palette?.text, dark.text)
    }
  } catch (err) {
    console.warn('Could not read startup theme', err)
    return dark
  }
}
