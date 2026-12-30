const { isDeepStrictEqual: equal } = require('node:util')
const { dec } = require('../common/pass-enc')

// Compare the same shape that toItems() supplied to the renderer. Old NeDB
// updates may also have persisted an extra id alongside the database _id.
function toItem (row) {
  if (!row) return null
  const { _id, ...item } = row
  if (item.passwordEncrypted && item.password) {
    item.password = dec(item.password)
    delete item.passwordEncrypted
  }
  return { ...item, id: _id }
}

function toRow ({ id, ...values }) {
  return { ...values, _id: id }
}

// Apply the requested order without dropping entries added by other windows
// or reinstating entries that were deleted while the list was open.
function applyOrder (before, after, current = before) {
  const known = new Set(before)
  const live = new Set(current)
  const requested = after.filter(id => !known.has(id) || live.has(id))
  return [...new Set([...requested, ...current.filter(id => !known.has(id))])]
}

// Host and credentials are saved together so a password cannot silently
// move to another host. Presentation edits such as title and color are independent.
const connectionKeys = new Set([
  'type', 'host', 'port', 'proxy', 'proxyCommand', 'hasHopping', 'connectionHoppings',
  'username', 'user', 'domain', 'password', 'authType', 'profile', 'usePasswordManager',
  'privateKey', 'privateKeyPath', 'passphrase', 'certificate', 'certificatePath',
  'identityFiles', 'identitiesOnly', 'discoverSshKeysWithPassword',
  'useSshAgent', 'sshAgent', 'agentIdentity', 'agentForward',
  'isMFA', 'interactiveValues', 'ignoreKeyboardInteractive', 'loginPrompt', 'passwordPrompt',
  'secure', 'nla', 'tls', 'ca', 'hostSubject',
  'baseURLAI', 'apiPathAI', 'apiKeyAI', 'authHeaderNameAI', 'proxyAI'
])

function editRow (name, current, before, after) {
  const keys = new Set(Object.keys({ ...before, ...after }).filter(key => !equal(before[key], after[key])))
  const row = { ...current }
  if (['bookmarks', 'profiles', 'aiConfigs'].includes(name) && [...keys].some(key => connectionKeys.has(key))) {
    for (const key of connectionKeys) keys.add(key)
  }
  if (name === 'workspaces' && (keys.has('layout') || keys.has('tabsByBatch'))) {
    keys.add('layout').add('tabsByBatch')
  }
  for (const key of keys) {
    if (after[key] === undefined) {
      delete row[key]
    } else if (name === 'bookmarkGroups' && (key === 'bookmarkIds' || key === 'bookmarkGroupIds')) {
      row[key] = applyOrder(before[key] || [], after[key], current[key] || [])
    } else if (key !== '__proto__') {
      row[key] = after[key]
    }
  }
  return row
}

function checkId (name, item) {
  const id = item?.id
  if (!id || (typeof id !== 'string' && !Number.isFinite(id)) || (item._id != null && item._id !== id)) {
    throw new Error('Invalid ' + name + ' ID')
  }
}

function createProfileData ({ dbAction, tables, saveUserConfig, getConfig, notify }) {
  const collections = new Set(tables.filter(name => !['data', 'lastStates', 'dbUpgradeLog', 'log'].includes(name)))
  let pending

  // Both adapters share one queue, including NeDB's asynchronous read/write
  // pairs. A rejected save must not block later saves or snapshot reads.
  function enqueue (task) {
    const result = (pending || Promise.resolve()).then(task)
    const done = () => {
      if (pending === barrier) pending = null
    }
    const barrier = result.then(done, done)
    pending = barrier
    return result
  }

  async function changeRows (name, { added = [], removed = [], updates = [], order, replace }) {
    if (replace) added = replace
    for (const item of [...added, ...removed]) checkId(name, item)
    for (const [before, after] of updates) {
      checkId(name, after)
      if (before.id !== after.id) throw new Error('Invalid ' + name + ' ID')
    }

    // A backup replaces the collection as it exists when this job runs.
    // Ordinary edits only touch the supplied rows, even from an older view.
    const bulk = replace || name === 'profiles' || updates.length + added.length > 100
      ? new Map((await dbAction(name, 'find', {})).map(row => [row._id, row]))
      : null
    const find = async id => toItem(bulk ? bulk.get(id) : await dbAction(name, 'findOne', { _id: id }))
    if (replace) {
      const ids = new Set(replace.map(item => item.id))
      removed = [...bulk.keys()].filter(id => !ids.has(id)).map(id => ({ id }))
      order = { after: [...ids] }
    }
    let changed = false
    let refresh = false
    for (const { id } of removed) {
      if (await dbAction(name, 'remove', { _id: id }, {})) changed = true
    }

    // Only an explicit addition can create a row. An edit arriving after
    // deletion refreshes the sender without recreating the deleted item.
    const missingFolder = []
    for (const [before, after] of updates) {
      const current = await find(after.id)
      if (!current) {
        refresh = true
        if (name === 'bookmarkGroups') {
          const old = new Set(before.bookmarkIds)
          missingFolder.push(...(after.bookmarkIds || []).filter(id => !old.has(id)))
        }
        continue
      }
      const row = editRow(name, current, before, after)
      refresh ||= !equal(row, after)
      if (!equal(row, current)) {
        await dbAction(name, 'update', { _id: row.id }, toRow(row), { upsert: false })
        changed = true
      }
    }
    // Two forms can choose the same short ID before either sees the other
    // save. Allocate against the live list inside the queue, before either
    // adapter can replace the first profile with the second.
    const extraProfileIds = []
    if (name === 'profiles' && !replace && added.length) {
      const requested = new Set(added.map(item => item.id))
      let next = bulk.size
      added = added.map(item => {
        const saved = bulk.get(item.id)
        if (!saved || !/^PROFILE\d*$/.test(item.id) || equal(toItem(saved), item)) return item
        let id
        do { id = 'PROFILE' + next++ } while (bulk.has(id) || requested.has(id))
        extraProfileIds.push(id)
        refresh = true
        return { ...item, id }
      })
    }
    const inserts = []
    for (const item of added) {
      if (!equal(await find(item.id), item)) inserts.push(toRow(item))
    }
    if (inserts.length) {
      await dbAction(name, 'insert', inserts)
      changed = true
    }

    // A newly saved bookmark still needs a visible destination if the
    // folder disappeared while its form was open.
    if (missingFolder.length) {
      const home = await dbAction(name, 'findOne', { _id: 'default' })
      if (home) {
        home.bookmarkIds = [...new Set([...(home.bookmarkIds || []), ...missingFolder])]
        await dbAction(name, 'update', { _id: home._id }, home, {})
        changed = true
      }
    }
    if (name === 'profiles' && !replace) {
      const selected = added.find(p => p.isDefault) ||
        updates.find(([old, p]) => !old.isDefault && p.isDefault && bulk.has(p.id))?.[1]
      if (selected) {
        for (const row of await dbAction(name, 'find', {})) {
          if (!row.isDefault || row._id === selected.id) continue
          delete row.isDefault
          await dbAction(name, 'update', { _id: row._id }, row, {})
          changed = refresh = true
        }
      }
    }
    if (order) {
      const query = { _id: name + ':order' }
      const saved = await dbAction('data', 'findOne', query)
      const value = replace ? order.after : applyOrder(order.before, order.after, saved?.value)
      // The requested ID still belongs to the first profile.
      for (const id of extraProfileIds) if (!value.includes(id)) value.push(id)
      refresh ||= !equal(value, order.after)
      if (!equal(value, saved?.value)) {
        await dbAction('data', 'update', query, { $set: { value } }, { upsert: true })
        changed ||= !equal(value, saved?.value || order.before || [])
      }
    }
    return { changed, refresh }
  }

  async function migrateFavorites (items) {
    // Local storage on a different port can still contain old favorites.
    const key = { _id: 'addressBookmarksLocal:imported' }
    const record = await dbAction('data', 'findOne', key)
    const imported = new Set(record?.value)
    const added = items.filter(item => !imported.has(item.id))
    if (!added.length) return { changed: false }
    const name = 'addressBookmarksLocal'
    const saved = await dbAction('data', 'findOne', { _id: name + ':order' })
    const before = saved?.value || []
    const ids = added.map(item => item.id)
    const result = await changeRows(name, { added, order: { before, after: [...before, ...ids] } })
    await dbAction('data', 'update', key, { $set: { value: [...imported, ...ids] } }, { upsert: true })
    return result
  }

  function commit (owner, name, change) {
    return enqueue(async () => {
      if (name !== 'config' && !collections.has(name)) throw new Error('Unknown profile collection')
      let result
      try {
        if (name === 'config') {
          const current = getConfig()
          const patch = change.replace || change.patch
          if (change.patch?.syncSetting) patch.syncSetting = { ...current.syncSetting, ...patch.syncSetting }
          const changed = Object.keys(patch).some(key => !equal(patch[key], current[key]))
          if (changed) await saveUserConfig(patch)
          result = { changed }
        } else if (name === 'addressBookmarksLocal' && change.migrate) {
          result = await migrateFavorites(change.added)
        } else {
          result = await changeRows(name, change)
        }
        return result
      } finally {
        // A failed batch may have committed some rows.
        if (!result || result.changed) notify(name, result ? owner : null)
      }
    })
  }

  return { enqueue, commit, collections, pending: () => pending }
}

module.exports = { createProfileData }
