import { pickBy } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { connectionMap } from '../common/constants/connection.ts'
import { resolveSshAuth } from '../common/ssh-auth-fields.ts'
import type { DataId } from '../common/bookmark-types'
import type { SessionFields } from './session-types'

const sections = [connectionMap.rdp, connectionMap.vnc, connectionMap.telnet, connectionMap.ftp]
type Section = typeof sections[number]

// A profile can replace provider settings, and SSH can remove old credentials
// entirely. Only the fields shared by these endpoints have known types.
export interface Endpoint extends SessionFields, Record<string, unknown> {
  id?: DataId
  type?: string
  title?: string
  host?: string
  port?: number | string
  profile?: DataId
  authType?: string
  username?: string
  user?: string
  password?: string
  privateKey?: string
  privateKeyPath?: string
  passphrase?: string
  certificate?: string
  certificatePath?: string
  agentIdentity?: string
  identityFiles?: readonly string[]
  identitiesOnly?: boolean
  discoverSshKeysWithPassword?: boolean
  usePasswordManager?: boolean
  domain?: string
  nla?: boolean
  nativeRdp?: boolean
  viewOnly?: boolean
  qualityLevel?: number
  compressionLevel?: number
  clipViewport?: boolean
  scaleViewport?: boolean
  shared?: boolean
  showDotCursor?: boolean
  connectionHoppings?: readonly Endpoint[]
}

// Explicitly mark each optional field as unchecked. A string index signature
// alone is structurally assignable to Endpoint, including its optional host.
export type UncheckedEndpoint = { [K in keyof Endpoint as K]?: unknown }

export type Profile = Endpoint & {
  id: DataId
  name?: string
  isDefault?: boolean
} & Partial<Record<Section, Endpoint>>

/**
 * A saved profile contains SSH credentials and optional protocol sections.
 * Apply only the selected endpoint's settings. Empty strings mean inherit,
 * while false and zero are explicit overrides.
 */
export function applyProfile (endpoint: Endpoint, profiles: readonly Profile[]): Endpoint {
  const { type, profile } = endpoint
  if (type === connectionMap.ssh || (!type && endpoint.host)) {
    return resolveSshAuth(endpoint, profiles)
  }
  if (!profile) return endpoint
  const saved = profiles.find(p => p.id === profile)
  if (!saved) return endpoint

  const preferences: Partial<Profile> = deepCopy(saved)
  let fields: Endpoint | undefined = preferences
  if (sections.includes(type as Section)) {
    fields = preferences[type as Section]
  } else {
    delete fields.id
    delete fields.name
    for (const key of sections) delete fields[key]
  }
  const overrides = pickBy(fields, value => value !== undefined && value !== '')
  // Only the bookmark can select the native RDP client.
  if (type === connectionMap.rdp) delete overrides.nativeRdp
  return { ...endpoint, ...overrides }
}
