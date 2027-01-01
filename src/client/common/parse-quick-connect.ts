/**
 * Quick Connect String Parser
 * Parses connection strings according to temp/quick-connect.wiki.md specification
 *
 * Supported Protocols: ssh, telnet, vnc, rdp, spice, serial, ftp, http, https, electerm, electerm-remote
 *
 * Basic Format:
 * protocol://[username:password@]host[:port]?anyQueryParam=anyValue&opts={"key":"value"}
 *
 * electerm:// Format (default type is ssh):
 * electerm://[username:password@]host[:port]?type=ssh&anyQueryParam=anyValue
 * electerm://host?type=telnet
 * electerm://user@host:22?type=vnc
 *
 * Shortcut Format (SSH default):
 * user@host
 * user@host:22
 * 192.168.1.100
 * 192.168.1.100:22
 */

import DANGEROUS_SESSION_FIELDS from './dangerous-session-fields.js'

const SUPPORTED_PROTOCOLS = ['ssh', 'telnet', 'vnc', 'rdp', 'spice', 'serial', 'ftp', 'http', 'https', 'electerm', 'electerm-remote'] as const

type Protocol = typeof SUPPORTED_PROTOCOLS[number]
type SshAuthType = 'password' | 'privateKey' | 'profiles'
export type DefaultsByType = Partial<Record<string, Record<string, unknown>>>

// opts can replace even familiar fields like port or url. Only type and host
// are protected, and Remote additionally validates its port and room fields.
type Overridable = 'port' | 'username' | 'user' | 'password' | 'url' | 'path' | 'baudRate' |
  'remoteRoom' | 'remoteFingerprint'
export type ParsedQuickConnect = Record<string, unknown> & Partial<Record<Overridable, unknown>> & (
  | { type: 'serial' | 'web', host?: never }
  | { type: Exclude<Protocol, 'serial' | 'http' | 'https' | 'electerm-remote'>, host: string }
  | { type: 'electerm-remote', host: string, port: number, remoteRoom?: string, remoteFingerprint?: string }
)

const REMOTE_PASSWORD_MASK = '********'

function parseRemoteServer (address: unknown) {
  // The desktop API reserves "official" for the built-in server.
  if (typeof address !== 'string' || address === 'official') return null
  const match = /^([a-z\d.-]{1,253})(?::(\d{1,5}))?$/i.exec(address)
  if (!match) return null
  const [, host, raw = '443'] = match
  const port = Number(raw)
  if (!port || port > 65535 || host.split('.').some(s => !s || s.length > 63 || /^-|-$/.test(s))) return null
  // WebSocket URLs interpret shortened or zero-padded IPv4 addresses
  // differently from the address shown in the invitation.
  try {
    const hostname = new URL('wss://' + host).hostname
    return hostname === host.toLowerCase() ? { host: hostname, port } : null
  } catch {
    return null
  }
}

// The official service always uses normal PKI. The local test broker uses ws.
function canPinRemoteServer (host: string) {
  return host !== 'remote.electerm.org' && host !== '127.0.0.1'
}

// Unpadded base64url SHA-256 digest, including canonical trailing bits.
function isRemoteFingerprint (value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)
}

function isRemoteLanAddress (host: unknown) {
  return typeof host === 'string' &&
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.)/.test(host) &&
    host.split('.').length === 4 &&
    host.split('.').every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
}

/**
 * Deny list for opts keys.
 *
 * `type` and `host` are parsed from the URL itself, so `opts` must not be able
 * to override them. Everything else is a field that reaches
 * child_process.spawn(), a shell, the environment, the terminal input stream or
 * the local desktop - see common/dangerous-session-fields.js.
 *
 * Deliberately a deny list rather than an allow list: a quick connect string
 * may legitimately carry any session option (encode, term, authType,
 * sshTunnels, ...), so an allow list would silently break every field it does
 * not know about.
 */
const OPTS_DENY_LIST = ['type', 'host', ...DANGEROUS_SESSION_FIELDS]

/**
 * Return a copy of an untrusted object without the denied keys.
 * @param {object} obj - untrusted object
 * @param {string[]} denyList - keys to drop
 * @returns {object} a new object with the denied keys removed
 */
function withoutDenied (obj: object, denyList = OPTS_DENY_LIST) {
  const out: Record<string, unknown> = { ...(obj || {}) }
  denyList.forEach(key => {
    delete out[key]
  })
  return out
}

/**
 * Tunnel types a quick connect string may carry. These listen on this computer
 * and connect out through the server. The other types (forwardRemoteToLocal and
 * remoteDynamicForward) listen on the server and connect out from this
 * computer, so whoever runs the server reaches localhost and the local network.
 */
const OPTS_TUNNEL_TYPES = ['forwardLocalToRemote', 'dynamicForward']

function withoutInboundTunnels (tunnels: unknown): unknown[] {
  return Array.isArray(tunnels)
    ? tunnels.filter(t => t && OPTS_TUNNEL_TYPES.includes(t.sshTunnel))
    : []
}

/**
 * Default ports for each protocol
 */
const DEFAULT_PORTS = {
  ssh: 22,
  telnet: 23,
  vnc: 5900,
  rdp: 3389,
  'electerm-remote': 7443,
  spice: 5900,
  serial: undefined, // Serial doesn't have a default port
  ftp: 21,
  http: 80,
  https: 443,
  electerm: 22 // electerm defaults to SSH port
} satisfies Record<Protocol, number | undefined>

/**
 * Default values for each protocol type
 * Based on src/client/components/bookmark-form/config
 */
const TYPE_DEFAULT_VALUES = {
  ssh: {
    port: 22,
    enableSsh: true,
    enableSftp: true,
    useSshAgent: true,
    agentForward: false,
    authType: 'password',
    term: 'xterm-256color',
    encode: 'utf-8',
    envLang: 'en_US.UTF-8'
  },
  telnet: {
    port: 23
  },
  vnc: {
    port: 5900,
    viewOnly: false,
    clipViewport: false,
    scaleViewport: true,
    qualityLevel: 3,
    compressionLevel: 1,
    shared: true
  },
  rdp: {
    port: 3389
  },
  'electerm-remote': { port: DEFAULT_PORTS['electerm-remote'] },
  spice: {
    port: 5900,
    viewOnly: false,
    scaleViewport: true
  },
  serial: {
    baudRate: 9600,
    dataBits: 8,
    lock: true,
    stopBits: 1,
    parity: 'none',
    rtscts: false,
    initialDtr: true,
    initialRts: true,
    xon: false,
    xoff: false,
    xany: false,
    term: 'xterm-256color',
    displayRaw: false
  },
  ftp: {
    port: 21,
    encode: 'utf-8',
    secure: false,
    ignorePasvIp: false,
    disableEpsv: false
  },
  web: {},
  local: {}
}

// Electerm writes raw JSON in quick-connect strings. Its strings can contain
// '&' and braces, so only the closing brace of the outer object ends opts.
function rawOptsLength (value: string) {
  const browserEncoded = /^\{\s*%/.test(value)
  const tokens = browserEncoded ? /%([\da-f]{2})|./gi : /./g
  let depth = 0
  let inString = false
  let escaped = false
  for (const token of value.matchAll(tokens)) {
    const char = token[1] ? String.fromCharCode(parseInt(token[1], 16)) : token[0]
    if (escaped) {
      escaped = false
    } else if (char === '\\' && inString) {
      escaped = true
    } else if (char === '"') {
      inString = !inString
    } else if (!inString && char === '{') {
      depth++
    } else if (!inString && char === '}') {
      depth--
      if (depth === 0) return token.index + token[0].length
    }
  }
  return 0
}

function hasSshIdentity (options: Record<string, unknown>) {
  return Boolean(options.privateKey || options.privateKeyPath || options.certificate || options.certificatePath ||
    options.identitiesOnly === true || Array.isArray(options.identityFiles))
}

function inferSshAuthType (values: Record<string, unknown>): SshAuthType {
  if ((['password', 'privateKey', 'profiles'] as unknown[]).includes(values.authType)) return values.authType as SshAuthType
  return hasSshIdentity(values) && !values.password ? 'privateKey' : 'password'
}

// A user editing a copied URL may type a literal percent sign in one field.
function decodeUserInfo (value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// URL treats backslashes as path separators and can trim whitespace. The
// whole candidate must be a server address, including any explicit port.
function isUrlServer (host: string) {
  if (/[\\\s]/.test(host)) return false
  try {
    return !!new URL('http://' + host).hostname
  } catch {
    return false
  }
}

// Older links may contain literal slashes and hashes in user info. Prefer
// the first valid server so an '@' later in the path cannot change it.
function urlPathIndex (address: string) {
  const delimiters = /[/#]/g
  let match
  while ((match = delimiters.exec(address))) {
    const index = match.index
    const at = address.indexOf('@', index)
    if (at < 0) return index
    const host = address.slice(address.lastIndexOf('@', index) + 1, index)
    if (isUrlServer(host)) return index
    delimiters.lastIndex = at + 1
  }
  return -1
}

/**
 * Parse a quick connect string into connection options
 * @param str - The connection string
 * @returns {object|null} - Parsed options or null if invalid
 */
function parseQuickConnect (str: unknown, { defaultAuthType = true } = {}): ParsedQuickConnect | null {
  if (!str || typeof str !== 'string') {
    return null
  }

  const trimmed = str.trim()
  if (!trimmed) {
    return null
  }

  try {
    // Strip trailing slashes (supports pasted URLs like host/ or ssh://host/)
    const input = trimmed.replace(/\/+$/, '')

    // Internet links carry no password or arbitrary session options.
    const invite = input.match(/^electerm-remote:\/\/([a-z\d.-]{1,253}:\d{1,5})\/(?:join\/([a-f\d]{32})|host\/([a-f\d]{64}))(?:#sha256=([\w-]+))?$/i)
    if (invite) {
      const [, address, invitation, permanent, remoteFingerprint] = invite
      const server = parseRemoteServer(address)
      if (!server || (remoteFingerprint && (!isRemoteFingerprint(remoteFingerprint) || !canPinRemoteServer(server.host)))) return null
      return {
        type: 'electerm-remote',
        ...server,
        remoteRoom: (invitation || permanent).toLowerCase(),
        ...(remoteFingerprint && { remoteFingerprint })
      }
    }

    // Detect protocol
    const protocolMatch = input.match(/^(ssh|telnet|vnc|rdp|spice|serial|ftp|https?|electerm|electerm-remote):\/\//i)

    let protocol = ''
    let connectionString = ''
    let originalProtocol = 'ssh'

    if (protocolMatch) {
      originalProtocol = protocolMatch[1].toLowerCase()
      protocol = originalProtocol
      // Normalize http/https to web
      if (protocol === 'http' || protocol === 'https') {
        protocol = 'web'
      }
      connectionString = input.slice(protocolMatch[0].length)
    } else {
      // Shortcut format - default to SSH
      // Match user@host or user@host:port or just host or host:port
      // Use last colon to determine port for host:port format
      // The password may itself start or end with '@'. Stop at the query.
      if (/^[\w.-]+(?::[^?]+)?@(?:[\w.-]+|\[[^\]]+\])/.test(input)) {
        // user@host, user:password@host, or user@host:port
        protocol = 'ssh'
        connectionString = input
      } else if (/^[\w.-]+:.*:[\d]+$/.test(input)) {
        // host:port format with colons in hostname (e.g., localhost:23344, zxd:localhost:23344)
        // Check if the last colon is followed by digits (port number)
        protocol = 'ssh'
        connectionString = input
      } else if (/^[\w.-]+:[\d]+$/.test(input)) {
        // host:port (no username, simple format like host:22)
        protocol = 'ssh'
        connectionString = input
      } else if (/^[\w.-]+$/.test(input)) {
        // just host
        protocol = 'ssh'
        connectionString = input
      } else {
        return null
      }
    }

    if (!(SUPPORTED_PROTOCOLS as readonly string[]).includes(protocol) && protocol !== 'web') {
      return null
    }

    let queryStr = ''
    let optsStr = ''
    let optsInFragment = false
    const queryIndex = connectionString.indexOf('?')
    // Copy Bookmark adds '?opts=' to a URL without a query and '&opts='
    // when a '?' is already present, even if that query is empty.
    const keepEmptyQuery = protocol === 'web' && queryIndex >= 0 && !connectionString.startsWith('?opts=', queryIndex)
    if (queryIndex >= 0) {
      queryStr = connectionString.slice(queryIndex + 1)
      connectionString = connectionString.slice(0, queryIndex)

      const prefix = queryStr.match(/(?:^|&)opts=(["']|%22)?(?:\s|%20|\+)*(?=\{|%7[bB])/)
      if (prefix) {
        const value = queryStr.slice(prefix.index! + prefix[0].length)
        const quote = prefix[1] || ''
        const rawLength = value.startsWith('{') ? rawOptsLength(value) : undefined
        // Raw JSON can contain both '&' and '#'. Look for a delimiter only
        // after the complete object, including when a fragment follows opts.
        const start = rawLength || 0
        const separator = value.slice(start).search(/[&#]/)
        const end = separator < 0 ? value.length : start + separator
        const field = value.slice(0, end)
        const json = field.slice(0, field.length - quote.length).trimEnd()
        if (field.endsWith(quote) && (rawLength === undefined || rawLength === json.length)) {
          optsStr = json
          optsInFragment = queryStr.slice(0, prefix.index).includes('#')
          queryStr = (queryStr.slice(0, prefix.index) + value.slice(end)).replace(/^&/, '')
        }
      }
    }

    let fragment = ''
    const hashIndex = queryStr.indexOf('#')
    if (hashIndex >= 0 && ['web', 'ftp', 'electerm'].includes(protocol)) {
      fragment = queryStr.slice(hashIndex)
      queryStr = queryStr.slice(0, hashIndex)
    }

    // The effective protocol determines whether the URL can have a path.
    let finalProtocol = protocol
    let webProtocol = originalProtocol
    if (protocol === 'electerm') {
      const params = new URLSearchParams(queryStr)
      finalProtocol = params.get('type') || params.get('tp') || 'ssh'
      if (!(SUPPORTED_PROTOCOLS as readonly string[]).includes(finalProtocol) && finalProtocol !== 'web') {
        return null
      }
      if (finalProtocol === 'http' || finalProtocol === 'https') {
        webProtocol = finalProtocol
        finalProtocol = 'web'
        params.delete('type')
        params.delete('tp')
        queryStr = params.toString()
      }
    }

    // Keep '@' and ':' in paths and fragments out of both credential and port
    // parsing. Web tabs need the suffix back, FTP sessions use just the server.
    let webPath = ''
    if (finalProtocol === 'web' || finalProtocol === 'ftp') {
      // Skip extra slashes before the server when locating the path. They
      // may still be part of a username in an older FTP bookmark.
      const leadingSlashes = connectionString.match(/^\/*/)![0]
      connectionString = connectionString.slice(leadingSlashes.length)
      const pathIndex = urlPathIndex(connectionString)
      if (pathIndex >= 0) {
        const suffix = connectionString.slice(pathIndex)
        connectionString = connectionString.slice(0, pathIndex)
        if (finalProtocol === 'web') {
          webPath = suffix
        } else if (suffix.includes('#')) {
          // A '?' after an FTP fragment belongs to the fragment.
          queryStr = ''
          optsStr = ''
        }
      }
      if (finalProtocol === 'ftp' && connectionString.includes('@')) {
        connectionString = leadingSlashes + connectionString
      }
    }

    let username = ''
    let password = ''
    let hostOrPath = ''
    let port = ''
    const atIndex = connectionString.lastIndexOf('@')
    if (atIndex !== -1) {
      // Has auth
      const authPart = connectionString.slice(0, atIndex)
      const hostPart = connectionString.slice(atIndex + 1)
      const colonIndex = authPart.indexOf(':')
      if (colonIndex !== -1) {
        username = authPart.slice(0, colonIndex)
        password = authPart.slice(colonIndex + 1)
      } else {
        username = authPart
      }
      // Older Copy Bookmark links used literal percent sequences.
      if (protocolMatch && !['serial', 'web'].includes(finalProtocol) && new URLSearchParams(queryStr).get('encodedUserInfo') === '1') {
        username = decodeUserInfo(username)
        password = decodeUserInfo(password)
      }
      // Parse host:port from hostPart
      const hostColonIndex = hostPart.endsWith(']') ? -1 : hostPart.lastIndexOf(':')
      if (hostColonIndex !== -1) {
        hostOrPath = hostPart.slice(0, hostColonIndex)
        port = hostPart.slice(hostColonIndex + 1)
      } else {
        hostOrPath = hostPart
      }
    } else {
      // No @ sign - check for special case: protocol://password:host (e.g., spice://password:host)
      // This only applies to spice protocol
      const ipv6 = /^(?:(.+):)?(\[[^\]]+\])(?::(\d+))?$/.exec(connectionString)
      if (protocol === 'spice' && ipv6) {
        // The colons inside the brackets separate neither a password nor a port.
        password = ipv6[1] || ''
        hostOrPath = ipv6[2]
        port = ipv6[3] || ''
      } else if (protocol === 'spice') {
        // Count colons in the connection string
        const colonCount = (connectionString.match(/:/g) || []).length

        if (colonCount >= 2) {
          // Multiple colons - could be password:host:port or host:port with IP
          // Use lastIndexOf for port, then check if first part is password or IP
          const lastColonIndex = connectionString.lastIndexOf(':')
          const portCandidate = connectionString.slice(lastColonIndex + 1)

          if (/^\d+$/.test(portCandidate)) {
            // Last part is a port number
            const hostPortPart = connectionString.slice(0, lastColonIndex)
            const secondLastColonIndex = hostPortPart.lastIndexOf(':')

            if (secondLastColonIndex !== -1) {
              // There's another colon - first part could be password
              const potentialPassword = hostPortPart.slice(0, secondLastColonIndex)
              const hostPart = hostPortPart.slice(secondLastColonIndex + 1)

              // Check if potentialPassword is NOT an IP/hostname
              // An IP/hostname should contain dots, a password typically doesn't
              // Also check it's not a simple number (port)
              const isIPorHostname = (potentialPassword.includes('.') || /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(potentialPassword))

              if (isIPorHostname) {
                // It's IP, no password
                hostOrPath = hostPortPart
                port = portCandidate
              } else {
                // It's password
                password = potentialPassword
                hostOrPath = hostPart
                port = portCandidate
              }
            } else {
              // Only one colon before the port - it's host:port
              hostOrPath = hostPortPart
              port = portCandidate
            }
          } else {
            // Last part is not a port
            hostOrPath = connectionString
          }
        } else if (colonCount === 1) {
          // Single colon - could be host:port or just a word with colon
          const colonIndex = connectionString.indexOf(':')
          const firstPart = connectionString.slice(0, colonIndex)
          const secondPart = connectionString.slice(colonIndex + 1)

          // Check if first part is an IP
          const isIP = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(firstPart)

          if (isIP) {
            // IP with port
            hostOrPath = firstPart
            port = secondPart
          } else if (/^\d+$/.test(secondPart)) {
            // Just a word with port number
            // This is likely password (for spice) or host without port
            // For spice, treat first part as host (not password) since there's only one colon
            hostOrPath = firstPart
            port = secondPart
          } else {
            // host or hostname
            hostOrPath = connectionString
          }
        } else {
          // No colon - just host
          hostOrPath = connectionString
        }
      } else {
        // Normal case - just host:port
        const hostColonIndex = connectionString.lastIndexOf(':')
        if (hostColonIndex !== -1) {
          // Make sure it's a port number (all digits)
          const potentialPort = connectionString.slice(hostColonIndex + 1)
          if (/^\d+$/.test(potentialPort) || (finalProtocol === 'ftp' && potentialPort === '')) {
            hostOrPath = connectionString.slice(0, hostColonIndex)
            port = potentialPort
          } else {
            hostOrPath = connectionString
          }
        } else {
          hostOrPath = connectionString
        }
      }
    }

    if (!hostOrPath) {
      return null
    }

    const opts: Record<string, unknown> & { type: string, host?: string } = {
      type: finalProtocol
    }

    // Handle different protocol types
    if (finalProtocol === 'serial') {
      // Serial: path is the port
      opts.path = hostOrPath
      if (port) {
        opts.baudRate = parseInt(port, 10)
      }
      // Parse query params for serial (like baudRate)
      if (queryStr) {
        const params = new URLSearchParams(queryStr)
        if (params.has('baudRate')) {
          opts.baudRate = parseInt(params.get('baudRate')!, 10)
        }
      }
    } else if (finalProtocol === 'web') {
      // Literal type=web keeps the electerm scheme and uses the HTTP default.
      const defaultPort = webProtocol === 'https' ? DEFAULT_PORTS.https : DEFAULT_PORTS.http
      const portPart = port && Number(port) !== defaultPort ? `:${port}` : ''
      const query = queryStr || keepEmptyQuery ? `?${queryStr}` : ''
      // Normalize a bare host/ but keep trailing slashes within web content.
      const suffix = webPath + query + fragment
      const trailing = suffix ? trimmed.slice(input.length) : ''
      opts.url = `${webProtocol}://${hostOrPath}${portPart}${suffix}${trailing}`
    } else {
      // SSH, Telnet, VNC, RDP, Spice, FTP
      // IPv6 brackets delimit the URL host but are not part of the address.
      opts.host = hostOrPath.replace(/^\[(.*:.*)\]$/, '$1')
      if (port) {
        opts.port = parseInt(port, 10)
      }
      if (username !== undefined && username !== '') {
        // FTP form uses 'user' instead of 'username'
        if (finalProtocol === 'ftp') {
          opts.user = username
        } else {
          opts.username = username
        }
      }
      if (password !== undefined && password !== '') {
        opts.password = password
      }
      // Parse query params for other protocols (like title)
      if (queryStr) {
        const params = new URLSearchParams(queryStr)
        if (params.has('title')) {
          opts.title = params.get('title')
        }
      }
    }

    // Copy Bookmark can append options to a web URL after its fragment.
    // The effective protocol is known now, including for electerm:// links.
    if (optsStr && (!optsInFragment || finalProtocol === 'web')) {
      try {
        if (/^%7b/i.test(optsStr)) {
          // Form encoding uses '+' for a space and '%2B' for a literal plus.
          optsStr = new URLSearchParams('opts=' + optsStr).get('opts')!
        } else if (/^\{\s*%/.test(optsStr)) {
          // Browser serialization keeps '+' literal. An existing %xx sequence
          // is indistinguishable from an escape introduced by the browser.
          optsStr = optsStr.replace(/(?:%[\da-f]{2})+/gi, decodeURIComponent)
        }
        const extraOpts: unknown = JSON.parse(optsStr)
        if (
          extraOpts &&
          typeof extraOpts === 'object' &&
          !Array.isArray(extraOpts)
        ) {
          Object.assign(opts, withoutDenied(extraOpts))
        }
        if ('sshTunnels' in opts) {
          opts.sshTunnels = withoutInboundTunnels(opts.sshTunnels)
        }
        // a hop entry is spread into a sub-session (server/session-hop.js),
        // so it is its own untrusted surface and needs the same filtering.
        // Only the dangerous fields apply here - unlike the top level, a hop
        // legitimately sets its own host and port.
        if (Array.isArray(opts.connectionHoppings)) {
          opts.connectionHoppings = opts.connectionHoppings
            .filter(hop => hop && typeof hop === 'object' && !Array.isArray(hop))
            .map(hop => withoutDenied(hop, DANGEROUS_SESSION_FIELDS))
        }
      } catch (err) {
        console.error('Failed to parse opts:', err)
      }
    }

    // Apply default values for the protocol type
    const typeDefaults = (TYPE_DEFAULT_VALUES as DefaultsByType)[finalProtocol]
    if (typeDefaults) {
      Object.keys(typeDefaults).forEach(key => {
        // Only apply default if not already set
        if (opts[key] === undefined) {
          if (key === 'authType' && !defaultAuthType) return
          if (key === 'authType' && finalProtocol === 'ssh') {
            opts.authType = inferSshAuthType(opts)
          } else {
            opts[key] = typeDefaults[key]
          }
        }
      })
    }

    if (finalProtocol === 'electerm-remote') {
      delete opts.remoteRoom
      delete opts.remoteFingerprint
      if (!isRemoteLanAddress(opts.host) || opts.username || (port && !/^\d+$/.test(port)) ||
        connectionString.endsWith(':') || !Number.isInteger(opts.port) || (opts.port as number) < 1 || (opts.port as number) > 65535) return null
      // Selecting the masked preview instead of using Copy still opens a password prompt.
      if (opts.password === REMOTE_PASSWORD_MASK) delete opts.password
    }
    return opts as ParsedQuickConnect
  } catch (error) {
    console.error('Error parsing quick connect string:', error)
    return null
  }
}

/**
 * Get default port for a protocol
 * @param {string} protocol - The protocol name
 * @returns {number|undefined} - Default port or undefined
 */
function getDefaultPort (protocol: string) {
  return (DEFAULT_PORTS as Partial<Record<string, number>>)[protocol]
}

/**
 * Get list of supported protocols
 * @returns {string[]} - List of supported protocols
 */
function getSupportedProtocols () {
  return [...SUPPORTED_PROTOCOLS]
}

export {
  parseQuickConnect,
  getDefaultPort,
  getSupportedProtocols,
  isRemoteLanAddress,
  parseRemoteServer,
  canPinRemoteServer,
  isRemoteFingerprint,
  REMOTE_PASSWORD_MASK,
  hasSshIdentity,
  inferSshAuthType,
  SUPPORTED_PROTOCOLS,
  DEFAULT_PORTS,
  TYPE_DEFAULT_VALUES,
  OPTS_DENY_LIST,
  DANGEROUS_SESSION_FIELDS
}
