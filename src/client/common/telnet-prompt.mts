// Match the Telnet transport's stringToRegExp when validating bookmark edits.
export function parseTelnetPrompt (value: string | RegExp) {
  if (value instanceof RegExp) return value
  const match = value.match(/^\/(.+)\/([gimsuy]*)$/)
  return match ? new RegExp(match[1], match[2]) : new RegExp(value)
}
