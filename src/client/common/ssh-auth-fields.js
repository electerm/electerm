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

export function resolveSshAuth (tab, profiles) {
  const useProfile = tab.authType === 'profiles' || (!tab.type && !tab.authType && tab.profile)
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

export function savedSshAuthFields (previous, values, { editIdentityFiles = false } = {}) {
  const result = sshAuthFields({ ...previous, ...values }, true)
  const usesKey = !result.authType || ['privateKey', 'passwordAndKey'].includes(result.authType)
  if (editIdentityFiles && Array.isArray(values.identityFiles) && usesKey) {
    // A replacement list from MCP also narrows the file-key fallback. Keep a
    // separately supplied key/path, but never carry over a removed credential.
    if (result.privateKey && values.privateKey === undefined) result.privateKey = ''
    if (result.privateKeyPath && values.privateKeyPath === undefined &&
        !values.identityFiles.includes(result.privateKeyPath)) result.privateKeyPath = ''
    return result
  }
  if (usesKey && previous?.identityFiles &&
      result.privateKey && result.privateKey !== previous.privateKey) {
    result.privateKeyPath = ''
    result.identityFiles = []
    if (result.identitiesOnly === false) result.identitiesOnly = true
    return result
  }
  if (usesKey && previous?.identityFiles &&
      (result.privateKeyPath || '') !== (previous.privateKeyPath || '')) {
    result.identityFiles = result.privateKeyPath ? [result.privateKeyPath] : []
    if (result.identitiesOnly === false) result.identitiesOnly = true
    if (result.privateKey === previous.privateKey) result.privateKey = ''
  }
  return result
}

// Older MCP bookmarks defaulted to password even when their only credential
// was a key. Repair persisted records before opening or editing them.
function upgradeEndpoint (bookmark) {
  if (!bookmark.profile && !bookmark.usePasswordManager && hasSshIdentity(bookmark)) {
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
