import { pickBy } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { connectionMap } from '../common/constants/connection.js'
import { resolveSshAuth } from '../common/ssh-auth-fields.js'

const sections = [connectionMap.rdp, connectionMap.vnc, connectionMap.telnet, connectionMap.ftp]

/**
 * A saved profile contains SSH credentials and optional protocol sections.
 * Apply only the selected endpoint's settings. Empty strings mean inherit,
 * while false and zero are explicit overrides.
 */
export function applyProfile (endpoint, profiles) {
  const { type, profile } = endpoint
  if (type === connectionMap.ssh || (!type && endpoint.host)) {
    return resolveSshAuth(endpoint, profiles)
  }
  if (!profile) return endpoint
  const saved = profiles.find(p => p.id === profile)
  if (!saved) return endpoint

  const preferences = deepCopy(saved)
  let fields = preferences
  if (sections.includes(type)) {
    fields = preferences[type]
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
