import deepCopy from 'json-deep-copy'
import { applyProfile, type Endpoint, type Profile } from './profile.ts'

/**
 * Resolve a single connection attempt, including its jump hosts. Profile
 * credentials belong to this attempt and must never be written into the
 * original bookmark, live tab or its history entry.
 */
export function resolveConnection (tab: Endpoint, profiles: readonly Profile[]) {
  const connection: Endpoint = deepCopy(tab)
  if (connection.connectionHoppings?.length) {
    connection.connectionHoppings = connection.connectionHoppings.map(hop => applyProfile(hop, profiles))
  }
  return applyProfile(connection, profiles)
}
