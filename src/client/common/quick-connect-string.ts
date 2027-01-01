/**
 * Quick Connect String Serializer
 *
 * The inverse of ./parse-quick-connect.ts: turn a bookmark (session config)
 * into the string form the quick connect box and the electerm:// deep link
 * accept, so the two stay round-trippable.
 *
 *   protocol://[[username][:password]@]host[:port]?opts={...}
 *
 * Anything the URL cannot carry (title, tunnels, hopping, terminal settings)
 * goes into `opts`. Fields on the shared dangerous list never do - they are in
 * DANGEROUS_SESSION_FIELDS and parseQuickConnect() drops them anyway.
 *
 * `encodedUserInfo=1` marks percent-encoded usernames and passwords.
 */
import DANGEROUS_SESSION_FIELDS from './dangerous-session-fields.js'
import { DEFAULT_PORTS, TYPE_DEFAULT_VALUES, hasSshIdentity, isRemoteFingerprint, type DefaultsByType } from './parse-quick-connect.ts'

interface QuickConnectBookmark extends Record<string, unknown> {
  type?: string
  host?: string
  port?: string | number
  username?: string
  user?: string
  password?: string
  url?: string
  path?: string
  baudRate?: string | number
  remoteRoom?: string
  remoteFingerprint?: string
}

// the protocols a bookmark type can actually be expressed as
const STRINGIFY_PROTOCOLS = ['ssh', 'telnet', 'vnc', 'rdp', 'spice', 'serial', 'ftp', 'electerm-remote']

// carried by the URL itself, internal to the config, or not connection data
const SKIP_FIELDS = [
  'id',
  'category',
  'color',
  'type',
  'host',
  'port',
  'username',
  'user',
  'password',
  'url',
  'path',
  'baudRate',
  'terminalBackground',
  ...DANGEROUS_SESSION_FIELDS
]

const isBlank = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (Array.isArray(v) && !v.length) ||
  (typeof v === 'object' && !Object.keys(v).length)

/**
 * The fields worth carrying in `opts`: everything the URL does not already
 * hold, minus the values parseQuickConnect() restores on its own (its per-type
 * defaults) and minus the empty ones a form leaves behind. A bookmark that is
 * all defaults serializes to just the URL.
 */
function buildOpts (bookmark: QuickConnectBookmark, type: string) {
  const defaults = (TYPE_DEFAULT_VALUES as DefaultsByType)[type] || {}
  const opts: Record<string, unknown> = {}
  Object.keys(bookmark).forEach(key => {
    if (SKIP_FIELDS.includes(key)) {
      return
    }
    const value = bookmark[key]
    // These empty values carry a setting the parser cannot infer from the URL.
    const emptyIdentityList = key === 'identityFiles' && Array.isArray(value)
    const remoteLocale = type === 'ssh' && key === 'envLang' && value === ''
    if (isBlank(value) && !emptyIdentityList && !remoteLocale) {
      return
    }
    if (
      key in defaults &&
      !(key === 'authType' && (hasSshIdentity(bookmark) || bookmark.agentIdentity)) &&
      JSON.stringify(defaults[key]) === JSON.stringify(value)
    ) {
      return
    }
    opts[key] = value
  })
  return Object.keys(opts).length ? opts : null
}

function appendOpts (str: string, bookmark: QuickConnectBookmark, type: string) {
  const opts = buildOpts(bookmark, type)
  return opts
    ? str + (str.includes('?') ? '&' : '?') + 'opts=' + JSON.stringify(opts)
    : str
}

/**
 * Serialize a bookmark into a quick connect string
 * @param {object} bookmark - bookmark / session config
 * @returns {string} quick connect string, '' when the type has no string form
 */
export function stringifyQuickConnect (bookmark: QuickConnectBookmark = {}) {
  const {
    type = 'ssh',
    host,
    port,
    username,
    user,
    password,
    url,
    path
  } = bookmark

  // web: the url already is the whole address, only the extras need carrying
  if (type === 'web') {
    return typeof url === 'string' && url ? appendOpts(url, bookmark, type) : ''
  }

  if (!STRINGIFY_PROTOCOLS.includes(type)) {
    return ''
  }

  if (type === 'serial') {
    if (!path) {
      return ''
    }
    const baudRate = isBlank(bookmark.baudRate) ? '' : `:${bookmark.baudRate}`
    return appendOpts(`serial://${path}${baudRate}`, bookmark, type)
  }

  if (!host) {
    return ''
  }

  if (type === 'electerm-remote' && bookmark.remoteRoom) {
    const path = bookmark.remoteRoom.length === 64 ? 'host' : 'join'
    const pin = bookmark.remoteFingerprint
    if (pin && !isRemoteFingerprint(pin)) return ''
    return `electerm-remote://${host}:${port}/${path}/${bookmark.remoteRoom}` + (pin ? '#sha256=' + pin : '')
  }
  const name = type === 'electerm-remote' ? '' : username || user
  // SPICE has no user name and VNC often none, so a password can stand alone
  const secret = isBlank(password) ? '' : `:${encodeURIComponent(password!)}`
  const auth = name || secret
    ? encodeURIComponent(name || '') + secret + '@'
    : ''

  // Show the listening port in Remote invitations, even when it is the default.
  const portStr = !isBlank(port) && (type === 'electerm-remote' || Number(port) !== DEFAULT_PORTS[type as keyof typeof DEFAULT_PORTS])
    ? `:${port}`
    : ''

  const urlHost = !host.startsWith('[') && host.indexOf(':') !== host.lastIndexOf(':')
    ? `[${host}]`
    : host
  const query = auth.includes('%') ? '?encodedUserInfo=1' : ''
  return appendOpts(`${type}://${auth}${urlHost}${portStr}${query}`, bookmark, type)
}

export default stringifyQuickConnect
