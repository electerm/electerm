import { isEqual } from 'lodash-es'
import { hasSshIdentity } from './parse-quick-connect.js'

const keyFields = ['privateKey', 'privateKeyPath', 'passphrase', 'certificate', 'certificatePath', 'identityFiles', 'identitiesOnly']

// editItem merges updates, so explicitly clear saved fields on a mode change.
export function sshAuthFields (tab, saving = false) {
  const fields = {
    password: [...keyFields, 'agentIdentity', 'profile'],
    privateKey: ['password', 'agentIdentity', 'profile'],
    passwordAndKey: ['agentIdentity', 'profile'],
    agent: [...keyFields, 'password', 'profile'],
    profiles: [...keyFields, 'password', 'agentIdentity']
  }[tab.authType]
  const result = { ...tab }
  for (const field of fields || []) {
    if (saving && result[field] !== undefined) result[field] = ['identityFiles', 'identitiesOnly'].includes(field) ? null : ''
    else delete result[field]
  }
  return result
}

function usesSshProfile (tab) {
  return tab.authType === 'profiles' || (!tab.type && !tab.authType && tab.profile)
}

export function resolveSshAuth (tab, profiles) {
  const useProfile = usesSshProfile(tab)
  const options = sshAuthFields(useProfile ? { ...tab, authType: 'profiles' } : tab)
  if (!useProfile || !tab.profile) return options
  const profile = profiles.find(p => p.id === tab.profile)
  if (!profile) return options
  if (profile.agentOnly) {
    return sshAuthFields({
      ...options,
      username: profile.username || options.username,
      authType: 'agent',
      agentIdentity: profile.agentIdentity
    })
  }
  for (const field of ['username', 'password', ...keyFields]) {
    if (profile[field] || (field === 'identitiesOnly' && profile[field] === false)) options[field] = profile[field]
  }
  return options
}

export function mergeSshIdentity (previous, values, { editIdentityFiles = false } = {}) {
  const result = { ...previous, ...values }
  if (!previous) return result
  if (editIdentityFiles && Array.isArray(values.identityFiles)) {
    // An explicitly supplied list also replaces the old disk fallback.
    if (result.privateKey && values.privateKey === undefined) result.privateKey = ''
    if (result.privateKeyPath && values.privateKeyPath === undefined &&
        !values.identityFiles.includes(result.privateKeyPath)) result.privateKeyPath = ''
  } else {
    const pathChanged = (result.privateKeyPath || '') !== (previous.privateKeyPath || '')
    const contentChanged = (result.privateKey || '') !== (previous.privateKey || '')
    if (contentChanged && result.privateKey && !pathChanged) result.privateKeyPath = ''
    if (pathChanged && !contentChanged && result.privateKey) result.privateKey = ''
    if ((previous.identityFiles || previous.privateKeyPath || previous.privateKey) && (pathChanged || contentChanged)) {
      result.identityFiles = result.privateKeyPath ? [result.privateKeyPath] : []
      if (result.identitiesOnly === false) result.identitiesOnly = true
    }
  }
  // Certificates can authorize a signer independently of the private key.
  // A replacement must retire the old certificate in both storage forms.
  const retired = (previous.privateKey && previous.privateKey !== result.privateKey) ||
    (previous.privateKeyPath && previous.privateKeyPath !== result.privateKeyPath) ||
    (Array.isArray(previous.identityFiles) && previous.identityFiles.some(file => !result.identityFiles?.includes(file)))
  if (retired && editIdentityFiles && Array.isArray(values.identityFiles) &&
      values.identitiesOnly === undefined && result.identitiesOnly === false) result.identitiesOnly = true
  const certPathChanged = (previous.certificatePath || '') !== (result.certificatePath || '')
  const certChanged = (previous.certificate || '') !== (result.certificate || '')
  if (previous.certificate && !certChanged && (retired || certPathChanged)) result.certificate = ''
  if (previous.certificatePath && !certPathChanged && (retired || (certChanged && result.certificate))) result.certificatePath = ''
  return result
}

export function hasLegacyPasswordKey (bookmark) {
  return Boolean(bookmark?.authType === 'password' && bookmark.password && (bookmark.privateKey || bookmark.privateKeyPath))
}

// The import preview edits a whole JSON object. Distinguish the fields the
// user changed from the old paths, contents and certificates still displayed.
export function editedSshAuthFields (previous, edited) {
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) throw new Error('Expected an SSH bookmark object')
  const changes = Object.create(null)
  for (const key of new Set([...Object.keys(previous), ...Object.keys(edited)])) {
    if (!isEqual(previous[key], edited[key])) changes[key] = edited[key]
  }
  return savedSshAuthFields(previous, changes, { editIdentityFiles: true })
}

export function savedSshAuthFields (previous, values, options) {
  const merged = mergeSshIdentity(previous, values, options)
  const saved = sshAuthFields(merged, true)
  // A rename must not erase a dormant legacy key before the owner can
  // choose Password + Private key. Active connections still use sshAuthFields.
  const explicitModeUpdate = options?.editIdentityFiles && values.authType !== undefined
  if (hasLegacyPasswordKey(previous) && hasLegacyPasswordKey(merged) && !explicitModeUpdate &&
      keyFields.every(field => isEqual(merged[field], previous[field]))) {
    for (const field of keyFields) {
      if (previous[field] !== undefined) saved[field] = previous[field]
    }
  }
  if (Array.isArray(previous?.connectionHoppings) && Array.isArray(values.connectionHoppings)) {
    const earlier = new Map(previous.connectionHoppings.filter(hop => hop?.id).map(hop => [hop.id, hop]))
    saved.connectionHoppings = values.connectionHoppings.map(hop => {
      const original = earlier.get(hop?.id)
      return original ? editedSshAuthFields(original, hop) : hop
    })
  }
  return saved
}

// Older MCP bookmarks defaulted to password even when their only credential
// was a key. Repair persisted records before opening or editing them.
function upgradeEndpoint (bookmark) {
  if (!usesSshProfile(bookmark) && !bookmark.usePasswordManager && hasSshIdentity(bookmark)) {
    if (!bookmark.authType) return { ...bookmark, authType: inferSshAuthType(bookmark) }
    if (bookmark.authType === 'password' && !bookmark.password) return { ...bookmark, authType: 'privateKey' }
    // Old password-plus-key records can also be intentional password-only
    // bookmarks with stale fields. Keep that mode until the owner selects both.
  }
  return bookmark
}

export function upgradeSshBookmark (bookmark) {
  const upgraded = (!bookmark.type || bookmark.type === 'ssh') ? upgradeEndpoint(bookmark) : bookmark
  if (!Array.isArray(bookmark.connectionHoppings)) return upgraded
  const connectionHoppings = bookmark.connectionHoppings
    .filter(hop => hop && typeof hop === 'object' && !Array.isArray(hop))
    .map(upgradeEndpoint)
  return { ...upgraded, connectionHoppings }
}

// With no explicit mode, a caller may supply both factors for one login.
export function inferSshAuthType (values) {
  if (values.authType) return values.authType
  if (hasSshIdentity(values)) {
    return values.password ? 'passwordAndKey' : 'privateKey'
  }
  return 'password'
}

export function cliSshAuthFields (values) {
  return sshAuthFields({ ...values, authType: inferSshAuthType(values) })
}
