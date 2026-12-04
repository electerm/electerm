// Bookmarks accept bare patterns and /pattern/flags literals.
module.exports = function parseTelnetPrompt (value) {
  if (value instanceof RegExp) return value
  const match = value.match(/^\/(.+)\/([gimsuy]*)$/)
  return match ? new RegExp(match[1], match[2]) : new RegExp(value)
}
