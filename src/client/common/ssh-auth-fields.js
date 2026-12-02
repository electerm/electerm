const keyFields = ['privateKey', 'privateKeyPath', 'passphrase', 'certificate', 'certificatePath', 'identityFiles']

// editItem merges updates, so explicitly clear saved fields on a mode change.
export function sshAuthFields (tab, saving = false) {
  const fields = {
    password: [...keyFields, 'agentIdentity', 'profile'],
    privateKey: ['password', 'agentIdentity', 'profile'],
    agent: [...keyFields, 'password', 'profile'],
    profiles: [...keyFields, 'password', 'agentIdentity']
  }[tab.authType]
  const result = { ...tab }
  for (const field of fields || []) {
    if (saving && result[field] !== undefined) result[field] = field === 'identityFiles' ? null : ''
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
    if (profile[field]) options[field] = profile[field]
  }
  return options
}

export function savedSshAuthFields (previous, values) {
  const result = sshAuthFields({ ...previous, ...values }, true)
  if (result.authType === 'privateKey' && previous?.identityFiles &&
      result.privateKey && result.privateKey !== previous.privateKey) {
    result.privateKeyPath = ''
    result.identityFiles = []
    return result
  }
  if (result.authType === 'privateKey' && previous?.identityFiles &&
      (result.privateKeyPath || '') !== (previous.privateKeyPath || '')) {
    result.identityFiles = result.privateKeyPath ? [result.privateKeyPath] : []
    if (result.privateKey === previous.privateKey) result.privateKey = ''
  }
  return result
}

// Older MCP bookmarks defaulted to password even when their only credential
// was a key. Repair persisted records before opening or editing them.
function upgradeEndpoint (bookmark) {
  if ((!bookmark.authType || bookmark.authType === 'password') &&
      !bookmark.password && !bookmark.usePasswordManager && !bookmark.profile &&
      (bookmark.privateKey || bookmark.privateKeyPath)) {
    return { ...bookmark, authType: 'privateKey' }
  }
  return bookmark
}

export function upgradeSshBookmark (bookmark) {
  if (bookmark.type && bookmark.type !== 'ssh') return bookmark
  const upgraded = upgradeEndpoint(bookmark)
  if (!Array.isArray(bookmark.connectionHoppings)) return upgraded
  return { ...upgraded, connectionHoppings: bookmark.connectionHoppings.map(upgradeEndpoint) }
}

export function cliSshAuthFields (values) {
  const authType = values.authType || (values.privateKeyPath || values.privateKey ? 'privateKey' : 'password')
  return sshAuthFields({ ...values, authType })
}
