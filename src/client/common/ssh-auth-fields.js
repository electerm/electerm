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
