const { test } = require('node:test')
const assert = require('node:assert/strict')

test('switching SSH modes clears incompatible fields in merge-based bookmark updates', async () => {
  const { sshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const stale = {
    type: 'ssh',
    username: 'bookmark',
    privateKey: 'stale',
    privateKeyPath: 'stale',
    passphrase: 'stale',
    certificate: 'stale',
    certificatePath: 'stale',
    identityFiles: ['stale'],
    password: 'stale',
    agentIdentity: 'stale',
    profile: 'chosen'
  }
  for (const authType of ['agent', 'password', 'profiles', 'privateKey']) {
    const tab = { ...stale, authType }
    const saved = { ...tab, ...sshAuthFields(tab, true) }
    const active = sshAuthFields(saved)
    for (const field of Object.keys(stale)) {
      if (!(field in active)) assert.ok(!saved[field], field + ' remained active in ' + authType)
    }
    assert.deepEqual(active, sshAuthFields(tab))
  }
  const bookmark = { ...stale, authType: 'profiles' }
  const base = { type: 'ssh', username: 'bookmark', authType: 'profiles', profile: 'chosen' }
  assert.deepEqual(resolveSshAuth(bookmark, []), base)
  assert.deepEqual(resolveSshAuth(bookmark, [{ id: 'chosen', password: 'new' }]), { ...base, password: 'new' })
  for (const username of ['root', 'admin']) {
    const profile = { id: 'chosen', username, agentOnly: true, agentIdentity: 'selected', privateKey: 'old' }
    assert.deepEqual(resolveSshAuth(bookmark, [profile]), {
      type: 'ssh', username, authType: 'agent', agentIdentity: 'selected'
    })
  }
  assert.equal(bookmark.privateKey, 'stale')
})

test('bookmark import replaces matching IDs only when requested, including duplicates across batches', async () => {
  const { importBookmarksById } = await import('../../client/common/import-bookmarks-by-id.js')
  for (const overwrite of [false, true]) {
    const old = { id: 'saved', privateKey: 'old' }
    const corrected = { id: 'saved', authType: 'profiles' }
    const unrelated = { id: 'other' }
    const current = [{ id: 'removed' }, old, unrelated]
    const incoming = [corrected, { id: 'new', title: 'first' }]
    current.shift()
    incoming.push({ id: 'new', title: 'last' })
    const bookmarks = importBookmarksById(current, incoming, overwrite)
    assert.deepEqual(bookmarks, [overwrite ? corrected : old, unrelated, { id: 'new', title: overwrite ? 'last' : 'first' }])
    assert.deepEqual(current, [old, unrelated])
  }
})

test('editing an imported path replaces the old allowlist for save and test', async () => {
  const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const original = { authType: 'privateKey', privateKeyPath: 'A', identityFiles: ['A', 'other'] }
  assert.deepEqual(savedSshAuthFields(original, original).identityFiles, ['A', 'other'])
  assert.deepEqual(savedSshAuthFields(original, { ...original, privateKeyPath: 'B' }).identityFiles, ['B'])
  assert.deepEqual(savedSshAuthFields(original, { ...original, privateKeyPath: '' }).identityFiles, [])
  const unrestricted = { ...original, identitiesOnly: false }
  assert.equal(savedSshAuthFields(unrestricted, { privateKeyPath: 'B' }).identitiesOnly, true)
  assert.equal(savedSshAuthFields(unrestricted, { privateKey: 'pasted' }).identitiesOnly, true)
})

test('MCP edits keep the password factor while replacing its paired identity', async () => {
  const { savedSshAuthFields, upgradeSshBookmark, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const previous = { type: 'ssh', password: 'factor', privateKeyPath: 'A', identityFiles: ['A'], identitiesOnly: false }
  for (const patch of [{ privateKeyPath: 'B' }, { privateKey: 'pasted' }]) {
    const saved = savedSshAuthFields(previous, patch, { editIdentityFiles: true })
    const active = resolveSshAuth(upgradeSshBookmark(JSON.parse(JSON.stringify(saved))), [])
    assert.equal(active.password, 'factor')
    assert.equal(active.identitiesOnly, true)
    assert.deepEqual(active.identityFiles, patch.privateKeyPath ? ['B'] : [])
    assert.equal(active.privateKeyPath, patch.privateKeyPath || '')
  }
})

test('editing an explicit identity list drops removed keys and preserves every supplied file', async () => {
  const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const previous = { authType: 'privateKey', privateKeyPath: 'A', identityFiles: ['A'] }
  const edited = savedSshAuthFields(previous, { identityFiles: ['B'] }, { editIdentityFiles: true })
  assert.deepEqual(edited.identityFiles, ['B'])
  assert.equal(edited.privateKeyPath, '')
  const both = savedSshAuthFields(previous, { privateKeyPath: 'B', identityFiles: ['B', 'C'] }, { editIdentityFiles: true })
  assert.deepEqual(both.identityFiles, ['B', 'C'])
  assert.equal(both.privateKeyPath, 'B')
})

test('identity edits keep replacement certificates and clear both forms of a retired certificate', async () => {
  const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const previous = {
    authType: 'privateKey', identityFiles: ['A', 'C'], privateKeyPath: 'A', identitiesOnly: false, certificate: 'old', certificatePath: 'old.pub'
  }
  const update = patch => savedSshAuthFields(previous, patch, { editIdentityFiles: true })
  assert.equal(update({ username: 'new' }).certificate, 'old')
  assert.equal(update({ identityFiles: ['C', 'A'] }).certificatePath, 'old.pub')
  const edited = update({ identityFiles: ['B'] })
  assert.equal(edited.identitiesOnly, true)
  assert.equal(edited.certificate, '')
  assert.equal(edited.certificatePath, '')
  const paired = update({ privateKeyPath: 'B', certificatePath: 'new.pub' })
  assert.equal(paired.certificate, '')
  assert.equal(paired.certificatePath, 'new.pub')
  assert.equal(update({ certificatePath: 'renewed.pub' }).certificate, '')
  assert.equal(update({ privateKey: 'new-key', certificate: 'new-cert' }).certificate, 'new-cert')
})

test('upgrade preserves key-only password-mode bookmarks and existing password logins', async () => {
  const { upgradeSshBookmark, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const legacy = { id: 'saved', type: 'ssh', authType: 'password', privateKeyPath: '/saved/key' }
  assert.equal(resolveSshAuth(upgradeSshBookmark(legacy), []).privateKeyPath, legacy.privateKeyPath)
  const inactiveProfile = { ...legacy, profile: 'old' }
  const profiles = [{ id: 'old', password: 'unused' }]
  assert.equal(resolveSshAuth(upgradeSshBookmark(inactiveProfile), profiles).privateKeyPath, legacy.privateKeyPath)
  const activeHop = { host: 'hop', profile: 'old', privateKeyPath: 'unused' }
  assert.equal(resolveSshAuth(upgradeSshBookmark(activeHop), profiles).password, 'unused')
  const { fixBookmarks } = await import('../../client/common/db-fix.js')
  const [imported] = fixBookmarks([{ ...legacy }])
  assert.equal(resolveSshAuth(imported, []).privateKeyPath, legacy.privateKeyPath)
  const [untyped] = fixBookmarks([{
    privateKey: 'saved', connectionHoppings: [null, false, [], { host: 'bastion', privateKeyPath: 'saved-hop' }]
  }])
  assert.equal(untyped.authType, 'privateKey')
  assert.equal(untyped.connectionHoppings.length, 1)
  assert.equal(untyped.connectionHoppings[0].authType, 'privateKey')
  for (const fields of [{ password: 'saved' }, { usePasswordManager: true }, { type: 'telnet' }]) {
    const bookmark = { ...legacy, ...fields }
    assert.equal(upgradeSshBookmark(bookmark), bookmark)
  }
})

test('editing a jump host keeps its agent settings and drops a replaced identity', async () => {
  const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const hop = {
    id: 'hop',
    authType: 'privateKey',
    identityFiles: ['A.pub'],
    useSshAgent: true,
    sshAgent: '/agent',
    privateKeyPath: 'A'
  }
  assert.deepEqual(savedSshAuthFields(hop, { username: 'root' }), { ...hop, username: 'root' })
  assert.deepEqual(savedSshAuthFields(hop, { privateKey: 'B' }), {
    ...hop, privateKey: 'B', privateKeyPath: '', identityFiles: []
  })
})

test('editing complete imported records keeps explicit list changes and matches reordered hops by ID', async () => {
  const { editedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const hop = id => ({ id, privateKeyPath: id, identityFiles: [id], certificate: id + '-cert' })
  const previous = { title: 'old', description: 'remove', connectionHoppings: [hop('a'), hop('b')] }
  const edited = editedSshAuthFields(previous, {
    title: 'new', connectionHoppings: [{ ...hop('b'), privateKeyPath: 'replacement' }, { ...hop('a'), identityFiles: ['only.pub'] }]
  })
  assert.equal(edited.description, undefined)
  assert.deepEqual(edited.connectionHoppings.map(h => [h.id, h.privateKeyPath, h.identityFiles, h.certificate]), [
    ['b', 'replacement', ['replacement'], ''], ['a', '', ['only.pub'], '']
  ])
})

test('CLI and quick-connect keep explicit identity lists when inferring SSH auth', async () => {
  const { cliSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const { parseQuickConnect } = require('../../app/common/parse-quick-connect')
  for (const options of [{ identityFiles: ['team.pub'] }, { identityFiles: [] }]) {
    const parsed = parseQuickConnect('ssh://user@example.test?opts=' + JSON.stringify(options))
    for (const tab of [parsed, cliSshAuthFields(options)]) {
      assert.equal(tab.authType, 'privateKey')
      assert.deepEqual(resolveSshAuth(tab, []).identityFiles, options.identityFiles)
    }
  }
})

test('CLI, MCP and quick-connect preserve standalone SSH identity and certificate settings', async () => {
  const { cliSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const { fixBookmarkData } = await import('../../client/components/bookmark-form/fix-bookmark-default.js')
  const { parseQuickConnect } = require('../../app/common/parse-quick-connect')
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.js')
  const pin = { agentIdentity: 'SHA256:' + 'A'.repeat(43) }
  for (const authType of [undefined, 'password']) {
    const options = { ...pin, authType }
    for (const tab of [
      cliSshAuthFields(options), fixBookmarkData({ type: 'ssh', host: 'example.test', ...options }),
      parseQuickConnect(stringifyQuickConnect({ type: 'ssh', host: 'example.test', ...options }))
    ]) {
      const active = resolveSshAuth(tab, [])
      assert.equal(active.authType, authType || 'agent')
      assert.equal(active.agentIdentity, authType ? undefined : pin.agentIdentity)
    }
  }
  for (const fields of [{ identitiesOnly: true }, { certificatePath: '/certificate' }, { certificate: 'certificate' }]) {
    for (const tab of [
      parseQuickConnect('ssh://user@example.test?opts=' + JSON.stringify(fields)),
      cliSshAuthFields(fields), fixBookmarkData({ type: 'ssh', host: 'example.test', ...fields })
    ]) {
      const active = resolveSshAuth(tab, [])
      assert.equal(active.authType, 'privateKey')
      for (const [key, value] of Object.entries(fields)) assert.equal(active[key], value)
    }
  }
})

test('an ambiguous old password bookmark can explicitly restore both saved factors', async () => {
  const { upgradeSshBookmark, savedSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const bookmark = upgradeSshBookmark({ type: 'ssh', authType: 'password', privateKeyPath: '/key', password: 'factor' })
  assert.equal(resolveSshAuth(bookmark, []).privateKeyPath, undefined)
  const renamed = savedSshAuthFields(bookmark, { title: 'renamed' }, { editIdentityFiles: true })
  assert.equal(renamed.privateKeyPath, '/key')
  assert.equal(resolveSshAuth(renamed, []).privateKeyPath, undefined)
  assert.equal(savedSshAuthFields(renamed, { authType: 'password' }, { editIdentityFiles: true }).privateKeyPath, '')
  const restored = savedSshAuthFields(renamed, { authType: 'passwordAndKey' })
  const active = resolveSshAuth(upgradeSshBookmark(JSON.parse(JSON.stringify(restored))), [])
  assert.equal(active.privateKeyPath, '/key')
  assert.equal(active.password, 'factor')
})

test('password-manager bookmarks retain their legacy key through metadata edits', async () => {
  const { upgradeSshBookmark, hasLegacyPasswordKey, savedSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const { wantsProvider } = await import('../../client/common/credential-provider-utils.js')
  const legacy = upgradeSshBookmark({
    host: 'fixture', type: 'ssh', authType: 'password', usePasswordManager: true, privateKeyPath: '/key', certificate: 'certificate'
  })
  const renamed = savedSshAuthFields(legacy, { title: 'new' }, { editIdentityFiles: true })
  assert.ok(hasLegacyPasswordKey(renamed))
  assert.equal(resolveSshAuth(renamed, []).privateKeyPath, undefined)
  const recovered = resolveSshAuth(savedSshAuthFields(renamed, { authType: 'passwordAndKey' }), [])
  assert.ok(wantsProvider(recovered))
  assert.equal(recovered.privateKeyPath, '/key')
  assert.equal(recovered.certificate, 'certificate')
  const cleared = savedSshAuthFields(renamed, { authType: 'password' }, { editIdentityFiles: true })
  assert.equal(cleared.privateKeyPath, '')
  assert.equal(cleared.certificate, '')
})

test('MCP SSH bookmark and session schemas accept the same agent settings on each hop', () => {
  const { z } = require('../../app/lib/zod')
  const { sshBookmarkSchema } = require('../../app/common/bookmark-zod-schemas')
  const { properties } = z.toJSONSchema(sshBookmarkSchema)
  const hop = properties.connectionHoppings.items.properties
  for (const field of ['useSshAgent', 'sshAgent', 'agentIdentity', 'identityFiles']) {
    assert.ok(properties[field])
    assert.deepEqual(hop[field], properties[field])
  }
})
