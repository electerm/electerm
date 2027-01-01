import type { Without } from './overlay'
import { inferSshAuthType } from '../common/parse-quick-connect.ts'

// Defaults for bookmark input only. Opening a stored bookmark must preserve
// its saved protocol options, including omitted fields in older records.

const defaultValues = {
  ssh: {
    port: 22,
    enableSsh: true,
    enableSftp: true,
    useSshAgent: true,
    agentForward: false,
    x11: false,
    term: 'xterm-256color',
    displayRaw: false,
    authType: 'password',
    encode: 'utf8',
    envLang: 'en_US.UTF-8',
    username: 'root'
  },
  telnet: {
    port: 23
  },
  serial: {
    encode: 'utf-8',
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    rtscts: false,
    initialDtr: true,
    initialRts: true,
    xon: false,
    xoff: false,
    xany: false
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
  ftp: {
    port: 21,
    secure: false,
    ignorePasvIp: false,
    disableEpsv: false
  }
}

type Defaults = typeof defaultValues
type Options = Defaults['ssh'] & Defaults['telnet'] & Defaults['serial'] &
  Defaults['vnc'] & Defaults['rdp'] & Defaults['ftp']

type InputOptions = {
  [K in Exclude<keyof Options, 'port'>]?: Options[K] | null
} & {
  type?: string | null
  port?: string | number | null
  hasHopping?: boolean
  connectionHoppings?: readonly object[] | null
}

type RequiredField = 'host' | 'path' | 'url'
const requiredFields: Partial<Record<string, RequiredField[]>> = {
  ssh: ['host'],
  telnet: ['host'],
  serial: ['path'],
  vnc: ['host'],
  rdp: ['host'],
  spice: ['host'],
  ftp: ['host'],
  web: ['url'],
  local: [],
  // Nested objects accepted by the bookmark generator.
  sshTunnelsItem: [],
  connectionHoppingsItem: []
}

// Only known protocols fill nullish fields. Options not covered by the
// selected protocol retain their original value, including null.
type Protocol<P> = P extends null | undefined | '' ? 'ssh' : P
type ProtocolOf<T> = 'type' extends keyof T ? Protocol<T['type']> : 'ssh'
type DefaultsFor<P> = P extends keyof Defaults ? Defaults[P] : {}
type Supplied<T, K> = K extends keyof T ? T[K] : never

type FixedBookmark<T, D = DefaultsFor<ProtocolOf<T>>> =
  Without<T, keyof Options | 'type' | 'hasHopping'> & {
    [K in keyof D]: D[K] | NonNullable<Supplied<T, K>>
  } & {
    [K in Exclude<keyof Options, keyof D>]?: Options[K] | Supplied<T, K>
  } & {
    type: ProtocolOf<T>
    hasHopping?: boolean
  }

type Primitive = string | number | boolean | null | undefined

// Keep the same inference for direct calls and Array.map. Each object
// variant has its own implicit protocol and supplied options.
type FixBookmarkData = <const T extends object | Primitive>(
  data: T & (Primitive | (object & InputOptions))
) => T extends object ? FixedBookmark<T> : T

export const fixBookmarkData = ((data: unknown) => {
  if (!data || typeof data !== 'object') {
    return data
  }

  const type = (data as InputOptions).type || 'ssh'
  if (!requiredFields[type]) {
    return data
  }

  const fixed: InputOptions & Record<string, unknown> = { ...data }

  if (!fixed.type) {
    fixed.type = type
  }

  const defaults = defaultValues[type as keyof Defaults] || {}
  for (const [key, value] of Object.entries(defaults)) {
    if (fixed[key] === undefined || fixed[key] === null) {
      fixed[key] = type === 'ssh' && key === 'authType' ? inferSshAuthType(fixed) : value
    }
  }

  if (fixed.connectionHoppings?.length) {
    fixed.hasHopping = true
  }

  return fixed
}) as FixBookmarkData

export function validateBookmarkData (data: unknown) {
  if (!data || typeof data !== 'object') {
    return {
      valid: false,
      errors: ['Invalid data format']
    }
  }

  const errors = getMissingRequiredFields(data).map(field => `Missing required field: ${field}`)
  return {
    valid: errors.length === 0,
    errors
  }
}

export function getMissingRequiredFields (data: unknown): RequiredField[] {
  if (!data || typeof data !== 'object') {
    return []
  }

  const type = (data as InputOptions).type || 'ssh'
  const required = requiredFields[type] || []
  const missing: RequiredField[] = []

  for (const field of required) {
    if (!(data as Record<string, unknown>)[field]) {
      missing.push(field)
    }
  }

  return missing
}

export default {
  fixBookmarkData,
  validateBookmarkData,
  getMissingRequiredFields
}
