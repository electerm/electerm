const { test } = require('node:test')
const assert = require('node:assert/strict')

test('switching SSH editor tabs preserves credentials and a profile supplies its own', async () => {
  const { savedSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const bookmark = {
    type: 'ssh',
    username: 'bookmark',
    password: 'saved',
    privateKeyPath: 'key',
    certificate: 'cert',
    passphrase: 'pass',
    identityFiles: ['key'],
    identitiesOnly: true,
    agentIdentity: 'pin',
    usePasswordManager: true,
    profile: 'chosen'
  }
  const profile = { id: 'chosen', username: 'admin', password: 'profile password', agentIdentity: 'profile pin' }
  let saved = bookmark
  for (const authType of ['password', 'privateKey', 'profiles', 'privateKey']) {
    saved = JSON.parse(JSON.stringify(savedSshAuthFields(saved, { authType })))
    assert.deepEqual(saved, { ...bookmark, authType })
    const active = resolveSshAuth(saved, [profile])
    if (authType === 'profiles') {
      const base = { type: 'ssh', username: 'bookmark', authType, profile: 'chosen', usePasswordManager: true }
      assert.deepEqual(resolveSshAuth(saved, []), base)
      assert.deepEqual(active, { ...base, username: 'admin', password: profile.password, agentIdentity: profile.agentIdentity })
    } else assert.deepEqual(active, saved)
  }
})

test('the bookmark password-manager opt-in applies to the selected profile username', async () => {
  const { resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const { wantsProvider, credentialTarget } = await import('../../client/common/credential-provider-utils.js')
  const bookmark = { type: 'ssh', host: 'fixture', authType: 'profiles', profile: 'chosen', password: 'bookmark', usePasswordManager: true }
  const profile = { id: 'chosen', username: 'admin', privateKeyPath: '/profile/key' }
  const active = resolveSshAuth(bookmark, [profile])
  assert.equal(active.password, undefined)
  assert.ok(wantsProvider(active))
  assert.equal(credentialTarget(active).username, 'admin')
  assert.equal(wantsProvider(resolveSshAuth(bookmark, [{ ...profile, password: 'saved' }])), false)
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
  const explicit = { privateKeyPath: 'B', identitiesOnly: false }
  assert.equal(savedSshAuthFields(unrestricted, explicit, { editIdentityFiles: true }).identitiesOnly, false)
  const ordinary = { privateKeyPath: 'A', identitiesOnly: false }
  assert.deepEqual(savedSshAuthFields(ordinary, { privateKeyPath: '' }), { privateKeyPath: '', identitiesOnly: false })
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
  const { fixBookmarks } = await import('../../client/common/db-fix.js')
  const [imported] = fixBookmarks([{ type: 'ssh', host: 'example.test', ...pin }])
  assert.equal(imported.authType, 'password')
  assert.equal(imported.agentIdentity, pin.agentIdentity)
  for (const authType of [undefined, 'password']) {
    const options = { ...pin, authType }
    for (const tab of [
      cliSshAuthFields(options), fixBookmarkData({ type: 'ssh', host: 'example.test', ...options }),
      parseQuickConnect(stringifyQuickConnect({ type: 'ssh', host: 'example.test', ...options }))
    ]) {
      const active = resolveSshAuth(tab, [])
      assert.equal(active.authType, 'password')
      assert.equal(active.agentIdentity, pin.agentIdentity)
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

test('saved credentials stay active through metadata edits until individually removed', async () => {
  const { upgradeSshBookmark, savedSshAuthFields, resolveSshAuth } = await import('../../client/common/ssh-auth-fields.js')
  const { wantsProvider } = await import('../../client/common/credential-provider-utils.js')
  for (const authType of ['password', 'privateKey', 'passwordAndKey', 'agent']) {
    const original = { type: 'ssh', host: 'fixture', authType, password: 'factor', privateKeyPath: '/key', certificate: 'cert', usePasswordManager: true }
    const saved = savedSshAuthFields(upgradeSshBookmark(original), { title: 'renamed' })
    const active = resolveSshAuth(JSON.parse(JSON.stringify(saved)), [])
    assert.ok(['privateKey', 'password'].includes(active.authType))
    assert.equal(active.password, 'factor')
    assert.equal(active.privateKeyPath, '/key')
    const withoutPassword = resolveSshAuth(savedSshAuthFields(saved, { password: '' }), [])
    assert.ok(wantsProvider(withoutPassword))
    assert.equal(withoutPassword.privateKeyPath, '/key')
    const withoutKey = savedSshAuthFields(saved, { privateKeyPath: '' })
    assert.equal(withoutKey.privateKeyPath, '')
    assert.equal(withoutKey.certificate, '')
    assert.equal(withoutKey.password, 'factor')
    assert.equal(withoutKey.identityFiles, undefined)
  }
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

test('rotating a bookmark password retains signing-key discovery for the same SSH login', async () => {
  const { savedSshAuthFields } = await import('../../client/common/ssh-auth-fields.js')
  const saved = { host: 'target', username: 'user', password: 'old', discoverSshKeysWithPassword: true }
  const rotated = savedSshAuthFields(saved, { password: 'new', port: 22, connectionHoppings: [] })
  assert.equal(rotated.discoverSshKeysWithPassword, true)
  for (const route of [{ proxy: 'socks5://proxy' }, { connectionHoppings: [{ host: 'jump' }] }]) {
    const edited = savedSshAuthFields({ ...rotated, ...route }, { proxyCommand: 'unused' })
    assert.equal(edited.discoverSshKeysWithPassword, true)
  }
  for (const edit of [{ password: '' }, { host: 'other' }, { username: 'other' }, { privateKeyPath: 'key' },
    { proxyCommand: 'other' }, { connectionHoppings: [{ host: 'jump' }] }]) {
    assert.ok(!savedSshAuthFields(rotated, edit).discoverSshKeysWithPassword)
  }
})

test('saving a prompted password rechecks the bookmark route after login', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const routes = [
    { proxy: 'socks5://other.example:1080' },
    { proxyCommand: 'ssh -W %h:%p other.example' },
    { hasHopping: true, connectionHoppings: [{ host: 'other.example' }] }
  ]
  for (const changed of routes) {
    const bookmark = { id: 'source', type: 'ssh', host: 'internal', username: 'ops' }
    const opts = { ...bookmark, from: 'bookmarks', srcId: bookmark.id, proxy: '' }
    const store = { bookmarks: [bookmark], config: {}, editItem: assert.fail }
    await openBookmarkSession(opts, store, () => {
      const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
      request.answers.set('typed', { username: 'ops', password: 'fixture' })
      Object.assign(bookmark, changed)
      return { acceptedPasswordPrompt: 'typed' }
    })
    // Connecting from an editor or tab that already has a different route
    // also leaves the bookmark out of the password dialog.
    await openBookmarkSession(opts, store, () => assert.equal(opts.bookmarkPasswordRequest, undefined))
  }
})

test('a quick connect password can be saved as a new bookmark after login', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const tab = {
    id: 'tab-1',
    _id: 'existing-database-row',
    passwordEncrypted: true,
    type: 'ssh',
    host: 'quick.example',
    port: 2222,
    username: 'ops',
    from: 'quickConnect',
    status: 'processing',
    batch: 0,
    tabCount: 1,
    autoTitle: true,
    keepaliveEnabled: true,
    oscTitle: 'title',
    isTransporting: true,
    sftpCreated: true,
    sshSftpSplitView: true,
    autoReConnect: true,
    _reloadState: '{}',
    isPinned: true,
    term: 'xterm-256color',
    encode: 'utf-8',
    enableSftp: true
  }
  const added = []
  const updates = []
  const groups = [{ id: 'default', bookmarkIds: ['old'] }]
  const store = {
    config: {},
    bookmarks: [],
    bookmarkGroups: groups,
    tabs: [tab],
    addItem: (item, type) => {
      assert.equal(type, 'bookmarks')
      added.push(item)
    },
    updateTab: (id, update) => {
      updates.push({ id, update })
    },
    editItem: assert.fail
  }
  const opts = { ...tab, tabId: tab.id, srcTabId: tab.id, type: 'remote', termType: 'ssh', proxy: '' }
  await openBookmarkSession(opts, store, () => {
    const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
    assert.equal(request.title, 'ops@quick.example:2222')
    assert.equal(request.username, 'ops')
    request.answers.set('typed', { username: 'ops', password: 'secret' })
    return { acceptedPasswordPrompt: 'typed' }
  })
  assert.equal(added.length, 1)
  const [bookmark] = added
  assert.equal(bookmark.type, 'ssh')
  assert.equal(bookmark.host, 'quick.example')
  assert.equal(bookmark.port, 2222)
  assert.equal(bookmark.username, 'ops')
  assert.equal(bookmark.password, 'secret')
  assert.equal(bookmark.title, 'ops@quick.example:2222')
  assert.ok(bookmark.id)
  for (const field of ['_id', 'passwordEncrypted', 'from', 'srcId', 'status', 'pane', 'batch', 'tabCount', 'keepaliveEnabled',
    'oscTitle', 'isTransporting', 'sftpCreated', 'sshSftpSplitView', 'autoReConnect', '_reloadState',
    'isPinned', 'autoTitle']) {
    assert.equal(Object.hasOwn(bookmark, field), false, field)
  }
  assert.deepEqual(groups[0].bookmarkIds, [bookmark.id, 'old'])
  assert.deepEqual(updates, [{
    id: 'tab-1',
    update: { username: 'ops', password: 'secret', from: 'bookmarks', srcId: bookmark.id }
  }])
})

test('a quick connect bookmark is only created when the prompted password authenticated', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const tab = { id: 'tab-2', type: 'ssh', host: 'quick.example', port: 22, from: 'quickConnect' }
  const added = []
  const store = {
    config: {},
    bookmarks: [],
    bookmarkGroups: [{ id: 'default', bookmarkIds: [] }],
    tabs: [tab],
    addItem: (item, type) => added.push(item),
    updateTab: assert.fail,
    editItem: assert.fail
  }
  for (const result of [{}, { acceptedPasswordPrompt: 'other' }]) {
    const opts = { ...tab, tabId: tab.id, type: 'remote', termType: 'ssh', proxy: '' }
    await openBookmarkSession(opts, store, () => {
      const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
      assert.equal(request.title, 'quick.example:22')
      assert.equal(request.username, undefined)
      request.answers.set('typed', { username: 'typed', password: 'secret' })
      return result
    })
    assert.equal(added.length, 0)
  }
  // An unchecked password box leaves the answers map empty.
  const opts = { ...tab, tabId: tab.id, type: 'remote', termType: 'ssh', proxy: '' }
  await openBookmarkSession(opts, store, () => {
    getBookmarkPasswordRequest(opts.bookmarkPasswordRequest).answers.clear()
    return { acceptedPasswordPrompt: 'typed' }
  })
  assert.equal(added.length, 0)
})

test('quick connect only offers to save a prompted password when a new bookmark is possible', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const tab = { id: 'tab-3', type: 'ssh', host: 'quick.example', port: 22, username: 'ops', from: 'quickConnect' }
  const store = {
    config: {},
    bookmarks: [],
    tabs: [tab],
    addItem: assert.fail,
    updateTab: assert.fail,
    editItem: assert.fail
  }
  for (const blocked of [{ shareFrom: { pid: 'x' } }, { password: 'saved' }, { isMFA: true },
    { interactiveValues: 'preset' }, { authType: 'profiles' }]) {
    const opts = { ...tab, tabId: tab.id, type: 'remote', termType: 'ssh', proxy: '', ...blocked }
    await openBookmarkSession(opts, store, () => {
      assert.equal(opts.bookmarkPasswordRequest, undefined)
      assert.equal(getBookmarkPasswordRequest(undefined), undefined)
    })
  }
})

test('saving a Quick Connect bookmark preserves a concurrent live tab edit', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const tab = { id: 'tab', type: 'ssh', host: 'quick.example', username: 'ops', from: 'quickConnect' }
  const opts = { ...tab, tabId: tab.id, proxy: '' }
  const added = []
  const store = {
    config: {},
    bookmarks: [],
    tabs: [tab],
    addItem: item => added.push(item),
    updateTab: assert.fail
  }
  await openBookmarkSession(opts, store, () => {
    getBookmarkPasswordRequest(opts.bookmarkPasswordRequest).answers.set('typed', { username: 'ops', password: 'accepted' })
    tab.password = 'edited'
    return { acceptedPasswordPrompt: 'typed' }
  })
  assert.equal(tab.password, 'edited')
  assert.equal(added[0].password, 'accepted')
})

test('a pending login preserves a concurrent bookmark password edit', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  for (const [before, after] of [['old', 'edited'], ['old', ''], [undefined, 'edited']]) {
    const bookmark = { id: 'source', host: 'internal', username: 'ops', password: before }
    const tab = { ...bookmark, id: 'tab', from: 'bookmarks', srcId: bookmark.id }
    const opts = { ...tab, tabId: tab.id, proxy: '' }
    const store = { config: {}, bookmarks: [bookmark], tabs: [tab], editItem: assert.fail, updateTab: assert.fail }
    await openBookmarkSession(opts, store, () => {
      const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
      request.answers.set('typed', { username: 'ops', password: 'replacement' })
      bookmark.password = after
      return { acceptedPasswordPrompt: 'typed' }
    })
    assert.equal(bookmark.password, after)
  }
})

test('replacing a provider password updates only an unchanged live tab', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const { credentialOptions } = await import('../../client/common/credential-provider-utils.js')
  for (const changed of [false, true]) {
    const bookmark = { id: 'source', type: 'ssh', host: 'internal', username: 'ops', usePasswordManager: true }
    const tab = { ...bookmark, id: 'tab', from: 'bookmarks', srcId: bookmark.id }
    const opts = { ...tab, tabId: tab.id, proxy: '', ...credentialOptions({ password: 'expired' }, tab.type) }
    const store = {
      config: {},
      bookmarks: [bookmark],
      tabs: [tab],
      editItem: (id, updates) => Object.assign(bookmark, updates),
      updateTab: (id, updates) => Object.assign(tab, updates)
    }
    await openBookmarkSession(opts, store, () => {
      const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
      request.answers.set('typed', { username: 'ops', password: 'replacement' })
      if (changed) tab.password = 'edited'
      return { acceptedPasswordPrompt: 'typed' }
    })
    assert.equal(bookmark.password, 'replacement')
    assert.equal(tab.password, changed ? 'edited' : 'replacement')
  }
})

test('a prompted password can replace a rejected saved bookmark password', async () => {
  const { openBookmarkSession, getBookmarkPasswordRequest } = await import('../../client/common/bookmark-password.js')
  const bookmark = { id: 'source', type: 'ssh', host: 'internal', username: 'ops', password: 'old' }
  const tab = { ...bookmark, id: 'tab-4', from: 'bookmarks', srcId: 'source' }
  const updated = []
  const store = {
    config: {},
    bookmarks: [bookmark],
    tabs: [tab],
    editItem: (id, update, type) => updated.push({ id, update, type }),
    updateTab: (id, update) => updated.push({ id, update, type: 'tab' }),
    addItem: assert.fail
  }
  const opts = { ...tab, tabId: tab.id, type: 'remote', termType: 'ssh', proxy: '' }
  await openBookmarkSession(opts, store, () => {
    const request = getBookmarkPasswordRequest(opts.bookmarkPasswordRequest)
    assert.equal(request.title, 'internal')
    assert.equal(request.username, 'ops')
    request.answers.set('typed', { username: 'ops', password: 'new' })
    return { acceptedPasswordPrompt: 'typed' }
  })
  assert.deepEqual(updated, [
    { id: 'source', update: { username: 'ops', password: 'new' }, type: 'bookmarks' },
    { id: 'tab-4', update: { username: 'ops', password: 'new' }, type: 'tab' }
  ])
  // When the saved password works there is no prompt and nothing changes.
  updated.length = 0
  await openBookmarkSession(opts, store, () => ({}))
  assert.equal(updated.length, 0)
})
