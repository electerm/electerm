/**
 * read themes from https://github.com/mbadolato/iTerm2-Color-Schemes/tree/master/electerm
 */

exports.listItermThemes = async (id) => {
  const all = require('@electerm/electerm-themes/dist/index.js')
  const themes = await Promise.all(all)
  if (id === undefined) return themes
  const theme = themes.find(item => {
    // The 1.x package shipped raw strings, 2.x supplies { name, text }.
    const name = typeof item === 'string' ? item.match(/^themeName=(.+)$/m)?.[1] : item.name
    return 'iterm#' + name === id
  })
  return theme ? [theme] : []
}
