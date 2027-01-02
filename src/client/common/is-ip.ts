// Titles can join an address to letters or underscores. Only digits extend an octet.
export function maskIPv4 (text?: string | null) {
  return text?.replace(/(?<!\d)(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}(?!\d)/g, '$1.*.*')
}

const ipv4Pattern = /^((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/
const strictIpv4Pattern = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
const hextetPattern = /^[\da-f]{1,4}$/i

function isValidIPv6 (input: string): boolean {
  if (!input.includes(':')) {
    return false
  }

  const parts = input.split('::')
  if (parts.length > 2) {
    return false
  }

  const left = parts[0] === '' ? [] : parts[0].split(':')
  const right = parts.length === 2 && parts[1] !== '' ? parts[1].split(':') : []
  if (left.some(part => part === '') || right.some(part => part === '')) {
    return false
  }

  const tail = parts.length === 2 ? right : left
  let ipv4Weight = 0
  const last = tail[tail.length - 1]
  if (last !== undefined && last.includes('.')) {
    if (!strictIpv4Pattern.test(last)) {
      return false
    }
    tail.pop()
    ipv4Weight = 2
  }

  if (!left.every(part => hextetPattern.test(part)) || !right.every(part => hextetPattern.test(part))) {
    return false
  }

  const groupCount = left.length + right.length + ipv4Weight
  return parts.length === 1 ? groupCount === 8 : groupCount <= 7
}

export function isValidIP (input: string) {
  if (ipv4Pattern.test(input)) {
    return true
  }

  return isValidIPv6(input)
}
