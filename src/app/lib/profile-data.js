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

// Apply a move only to IDs the sender actually saw. A stale order must
// neither drop a concurrent insertion nor bring a removed ID back.
function mergeOrder (before, after, current) {
  const base = new Set(before)
  const next = new Set(after)
  const live = new Set(current)
  const kept = current.filter(id => !base.has(id) || next.has(id))
  // Compare moves using just the common IDs. If both editors rearranged
  // them differently, retain the committed move but still merge additions.
  const previous = before.filter(id => next.has(id) && live.has(id))
  const requested = after.filter(id => base.has(id) && live.has(id))
  const existing = kept.filter(id => base.has(id))
  const moved = !equal(previous, requested)
  const conflict = moved && !equal(previous, existing) && !equal(requested, existing)
  if (moved && !conflict) {
    const ids = after.filter(id => live.has(id) || !base.has(id))
    for (const id of kept) if (!base.has(id)) ids.push(id)
    return { value: [...new Set(ids)], conflict }
  }
  // Place a run of fresh IDs before its next surviving neighbour.
  const insert = new Map()
  let pending = []
  for (const id of after) {
    if (!base.has(id) && !live.has(id)) pending.push(id)
    if (live.has(id) && pending.length) {
      insert.set(id, pending)
      pending = []
    }
  }
  const value = [...kept.flatMap(id => [...(insert.get(id) || []), id]), ...pending]
  return { value, conflict }
}

// An endpoint and its authentication fields describe one connection. Never
// combine credentials edited in one window with a host changed in another.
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

const record = value => value && typeof value === 'object' && !Array.isArray(value)

// Each destination and its credentials travel together. A background
// timestamp, a schedule change or another provider is independent.
function syncProvider (key) {
  if (!key.endsWith('LastSyncTime')) return key.match(/^(github|gitee|custom|cloud|webdav)[A-Z]/)?.[1]
}

function changedSyncProviders (before, after, current) {
  const changed = new Set()
  for (const key of new Set([...Object.keys(before), ...Object.keys(current)])) {
    const provider = syncProvider(key)
    if (provider && !equal(before[key], current[key]) && !equal(after[key], current[key])) changed.add(provider)
  }
  return changed
}

// Three-way merge. Only fields edited relative to the sender's own snapshot
// are eligible for a write. Two edits of the same field keep the committed
// value and report the collision to the second editor.
function mergeFields (before, after, current, name) {
  const merged = { ...current }
  let conflict = false
  const changedConnection = ['bookmarks', 'profiles', 'aiConfigs'].includes(name) &&
    [...connectionKeys].some(key => !equal(current[key], before[key]) && !equal(current[key], after[key]))
  // Batch indices refer to panes in this particular layout. A competing
  // overwrite must not splice tabs from a different layout into the winner.
  const changedWorkspace = name === 'workspaces' &&
    (current.layout !== before.layout || !equal(current.tabsByBatch, before.tabsByBatch))
  const providers = name === 'syncSetting' && changedSyncProviders(before, after, current)
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (['__proto__', 'constructor', 'prototype', '_id'].includes(key)) continue
    if (name && key === 'id') continue
    const old = before[key]
    const value = after[key]
    const saved = current[key]
    if (equal(old, value) || equal(saved, value)) continue
    if (providers && providers.has(syncProvider(key))) {
      conflict = true
    } else if (changedWorkspace && (key === 'layout' || key === 'tabsByBatch')) {
      conflict = true
    } else if (changedConnection && connectionKeys.has(key)) {
      conflict = true
    } else if (equal(old, saved)) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    } else if (name === 'bookmarkGroups' && ['bookmarkIds', 'bookmarkGroupIds'].includes(key) &&
      Array.isArray(saved) && Array.isArray(value)) {
      const order = mergeOrder(old || [], value, saved)
      merged[key] = order.value
      conflict ||= order.conflict
    } else if (record(saved) && record(value) && (old === undefined || record(old))) {
      // SSH credentials live at the top level. Each other protocol has
      // its own account, independent of the rest of the profile.
      const account = name === 'profiles' && ['ftp', 'rdp', 'telnet', 'vnc'].includes(key)
      const scope = key === 'syncSetting' ? key : (account ? name : undefined)
      const child = mergeFields(old || {}, value, saved, scope)
      merged[key] = child.merged
      conflict ||= child.conflict
    } else {
      conflict = true
    }
  }
  return { merged, conflict }
}

// Two valid moves in different windows can put each group inside the other.
// Follow the proposed parent links, sharing checked paths across siblings.
// Reject only changed links on the cycle. Restoring their old parents can
// expose another cycle, so recheck if any links were rejected.
function rejectGroupCycles (parents, from, to, conflicts) {
  let previous
  do {
    previous = conflicts.size
    const seen = new Set()
    for (const [id, target] of to) {
      if (seen.has(id) || conflicts.has(id) || parents.get(id) === target) continue
      const path = []
      let current = id
      while (current !== undefined && !seen.has(current)) {
        seen.add(current)
        path.push(current)
        const moving = !conflicts.has(current) && (from.has(current) || to.has(current))
        current = moving ? to.get(current) : parents.get(current)
      }
      const start = path.indexOf(current)
      if (start < 0) continue
      for (const member of path.slice(start)) {
        if (to.has(member) && to.get(member) !== parents.get(member)) conflicts.add(member)
      }
    }
  } while (previous !== conflicts.size)
}

// A move spans two rows. Check its source and destination against the same
// snapshot, including parents the sender didn't edit and moves from the root.
function groupMoveConflicts (groups, { added, removed, updates }, retained, unassigned) {
  const changes = [...updates, ...removed.map(item => [item, {}]), ...added.map(item => [{}, item])]
  const moves = ['bookmarkIds', 'bookmarkGroupIds'].map(key => {
    const from = new Map()
    const to = new Map()
    for (const [before, after] of changes) {
      const old = new Set(before[key])
      const next = new Set(after[key])
      for (const id of old) if (!next.has(id)) from.set(id, before.id)
      for (const id of next) if (!old.has(id)) to.set(id, after.id)
    }
    const parents = new Map()
    for (const group of groups.values()) {
      for (const id of group[key] || []) parents.set(id, group._id)
    }
    return { key, from, to, parents }
  })

  const unavailable = new Set()
  for (const [before] of updates) if (!groups.has(before.id)) unavailable.add(before.id)
  for (const item of added) if (groups.has(item.id)) unavailable.add(item.id)
  // Deleting a group transfers its contents to the parent. Keep the source
  // and its children together if the parent is gone or the source changed.
  const folders = moves.find(move => move.key === 'bookmarkGroupIds')
  for (const item of removed) {
    if (!groups.has(item.id)) continue
    const missing = moves.some(({ key, to }) => item[key]?.some(id => unavailable.has(to.get(id))))
    // A move between parents at the same level leaves the row unchanged.
    const moved = folders.from.get(item.id) !== folders.parents.get(item.id)
    if (missing || moved || !equal(toItem(groups.get(item.id)), item)) retained.add(item.id)
  }

  const blocked = new Map()
  const newGroups = new Set(added.map(item => item.id))
  for (const { key, from, to, parents } of moves) {
    if (!from.size && !to.size) continue
    const conflicts = new Set()
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const parent = parents.get(id)
      if (parent === to.get(id)) continue
      // A deleted top-level folder and a live root both lack a parent.
      // Check the child itself before accepting a new link to it.
      if (key === 'bookmarkGroupIds' && to.has(id) && !groups.has(id) && !newGroups.has(id)) {
        conflicts.add(id)
        continue
      }
      if (key === 'bookmarkIds') {
        // A replacement import or bulk deletion may drop a bookmark's
        // membership even though a peer edit kept the bookmark itself.
        const dropped = from.has(id) && !to.has(id)
        const missingTarget = !parents.has(id) && !from.has(id) && unavailable.has(to.get(id))
        if (dropped || missingTarget) unassigned.add(id)
      }
      if (parent !== from.get(id) || retained.has(parent) || unavailable.has(to.get(id)) ||
        (key === 'bookmarkGroupIds' && retained.has(id))) conflicts.add(id)
    }
    if (key === 'bookmarkGroupIds' && to.size) rejectGroupCycles(parents, from, to, conflicts)
    if (conflicts.size) blocked.set(key, conflicts)
  }
  if (!blocked.size) return

  // Omit conflicting moves from both sides of the diff so mergeOrder keeps
  // the saved memberships while still applying unrelated additions.
  return item => {
    const result = { ...item }
    for (const [key, ids] of blocked) {
      if (item[key]) result[key] = item[key].filter(id => !ids.has(id))
    }
    if (blocked.get('bookmarkGroupIds')?.has(item.id)) delete result.level
    return result
  }
}

function createProfileData ({ dbAction, tables, saveUserConfig, getConfig, notify }) {
  const collections = new Set(tables.filter(name => !['data', 'lastStates', 'dbUpgradeLog', 'log'].includes(name)))
  const deletedProfileIds = new Set()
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

  // The form displays the ID before Save. Coordinate the original short
  // names across open forms as well as the records already on disk.
  function reserveProfileId (state, windows, localIds) {
    return enqueue(async () => {
      if (!localIds) {
        delete state.profileDraftId
        return
      }
      const rows = await dbAction('profiles', 'find', {})
      const used = new Set([...localIds, ...rows.map(p => p._id)])
      for (const peer of windows) {
        if (peer !== state && peer.profileDraftId) used.add(peer.profileDraftId)
      }
      let n = Math.max(rows.length, localIds.length)
      let id = 'PROFILE' + (n || '')
      while (used.has(id) || deletedProfileIds.has(id)) id = 'PROFILE' + ++n
      state.profileDraftId = id
      return id
    })
  }

  // Bookmark rows and their memberships are saved separately. File only
  // live, still unassigned IDs in default after applying all group changes.
  async function recoverBookmarks (ids, previousHome) {
    const groups = await dbAction('bookmarkGroups', 'find', {})
    const home = groups.find(group => group._id === 'default') || groups[0]
    for (const group of groups) {
      for (const id of group.bookmarkIds || []) ids.delete(id)
    }
    const live = []
    if (ids.size > 100) {
      const existing = new Set((await dbAction('bookmarks', 'find', {})).map(item => item._id))
      for (const id of ids) if (existing.has(id)) live.push(id)
    } else {
      for (const id of ids) {
        if (await dbAction('bookmarks', 'findOne', { _id: id })) live.push(id)
      }
    }
    if (!live.length) return
    if (!home) {
      // A sparse backup can replace every folder. Rebuild the default
      // with just the survivors, without restoring old child links.
      await dbAction('bookmarkGroups', 'insert', {
        _id: 'default', title: 'default', ...previousHome, bookmarkIds: live, bookmarkGroupIds: []
      })
      return { created: true }
    }
    const bookmarkIds = [...(home.bookmarkIds || []), ...live]
    await dbAction('bookmarkGroups', 'update', { _id: home._id }, { ...home, bookmarkIds }, { upsert: false })
    return { created: false }
  }

  async function changeRows (name, { added, removed, updates, order }) {
    // Fail before removing old rows if any replacement cannot be addressed
    // consistently by both the watcher and the database.
    function checkId (item) {
      const id = item?.id
      if (!id || (typeof id !== 'string' && !Number.isFinite(id)) || (item._id != null && item._id !== id)) {
        throw new Error('Invalid ' + name + ' ID')
      }
    }
    added.forEach(checkId)
    removed.forEach(checkId)
    for (const [before, after] of updates) {
      checkId(before)
      checkId(after)
      if (before.id !== after.id) throw new Error('Invalid ' + name + ' ID')
    }
    const inserts = new Map()
    const retained = new Set()
    const unassigned = new Set()
    let conflict = false
    let refresh = false
    let changed = false
    // Snapshot once for bulk imports instead of decrypting the same table
    // or paying an async NeDB round trip for each of thousands of rows.
    const selecting = name === 'profiles' && (added.find(item => item.isDefault) ||
      updates.find(([before, after]) => !before.isDefault && after.isDefault)?.[1])
    const bulk = name === 'bookmarkGroups' || selecting || added.length + removed.length + updates.length > 100
      ? new Map((await dbAction(name, 'find', {})).map(row => [row._id, row]))
      : null
    if (selecting) {
      // The default is one choice across all rows. Changing it must also
      // clear the previous default, or neither half of the move may win.
      const previous = [...removed, ...updates.map(([before]) => before)].find(item => item.isDefault)
      const current = [...bulk.values()].find(row => row.isDefault)
      const target = bulk.get(selecting.id)
      const available = added.includes(selecting) ? !target : !!target
      const retainedDefault = previous && removed.includes(previous) && !equal(previous, toItem(current))
      if (current?._id !== selecting.id && (previous?.id !== current?._id || !available || retainedDefault)) {
        conflict = true
        const omitDefault = ({ isDefault, ...item }) => item
        added = added.map(omitDefault)
        updates = updates.map(pair => pair.map(omitDefault))
        if (previous && removed.includes(previous)) retained.add(previous.id)
      }
    }
    if (name === 'bookmarkGroups') {
      const omitConflicts = groupMoveConflicts(bulk, { added, removed, updates }, retained, unassigned)
      if (omitConflicts) {
        conflict = true
        added = added.map(omitConflicts)
        updates = updates.map(pair => pair.map(omitConflicts))
      }
    }
    const find = async id => toItem(bulk ? bulk.get(id) : await dbAction(name, 'findOne', { _id: id }))
    for (const item of removed) {
      const current = await find(item.id)
      if (!current) continue
      if (retained.has(item.id) || !equal(current, item)) {
        conflict = true
        retained.add(item.id)
        continue
      }
      await dbAction(name, 'remove', { _id: item.id }, {})
      // Another window can still be editing this ID until the app exits.
      if (name === 'profiles') deletedProfileIds.add(item.id)
      changed = true
    }
    for (const [before, after] of updates) {
      const { id } = before
      const current = await find(id)
      if (!current) {
        conflict = true
        continue
      }
      const result = mergeFields(before, after, current, name)
      conflict ||= result.conflict
      refresh ||= !equal(result.merged, after)
      if (!equal(current, result.merged)) {
        await dbAction(name, 'update', { _id: id }, toRow(result.merged), { upsert: false })
        changed = true
      }
    }
    for (const item of added) {
      const current = inserts.get(item.id) || await find(item.id)
      if (!current) inserts.set(item.id, item)
      else if (!equal(current, item)) conflict = true
    }
    if (inserts.size) {
      await dbAction(name, 'insert', [...inserts.values()].map(toRow))
      changed = true
    }
    const recovery = unassigned.size && await recoverBookmarks(unassigned, bulk.get('default'))
    if (recovery) {
      refresh = true
      changed = true
    }
    if (order) {
      const query = { _id: name + ':order' }
      const saved = await dbAction('data', 'findOne', query)
      const before = order.before.filter(id => !retained.has(id))
      const { value, conflict: orderConflict } = mergeOrder(before, order.after, saved?.value || order.before)
      if (recovery?.created && !value.includes('default')) value.unshift('default')
      conflict ||= orderConflict
      refresh ||= !equal(value, order.after)
      if (!equal(value, saved?.value)) {
        await dbAction('data', 'update', query, { $set: { value } }, { upsert: true })
        changed ||= !equal(value, saved?.value || order.before)
      }
    }
    return { conflict, refresh, changed }
  }

  function commit (owner, name, change) {
    return enqueue(async () => {
      if (name !== 'config' && !collections.has(name)) throw new Error('Unknown profile collection')
      let result
      try {
        if (name === 'config') {
          const current = getConfig()
          const { merged, conflict } = mergeFields(change.before, change.after, current, name)
          const patch = {}
          for (const key of Object.keys(change.after)) {
            if (!equal(current[key], merged[key])) patch[key] = merged[key]
          }
          const changed = Object.keys(patch).length > 0
          if (changed) await saveUserConfig(patch)
          const refresh = Object.keys(change.after).some(key => !equal(change.after[key], merged[key]))
          result = { conflict, refresh, changed }
        } else if (name === 'addressBookmarksLocal' && change.migrate) {
          // Legacy lists are origin-local. A different port may have saved
          // new favorites first, or may still hold a copy of a deleted one.
          // Remember imported IDs independently of the current order.
          const key = { _id: name + ':imported' }
          const record = await dbAction('data', 'findOne', key)
          const imported = new Set(record?.value || [])
          const added = change.added.filter(item => !imported.has(item.id))
          result = { conflict: false, changed: false }
          if (added.length) {
            const order = { before: [], after: added.map(item => item.id) }
            result = await changeRows(name, { added, order, removed: [], updates: [] })
            if (!result.conflict) {
              const value = [...imported, ...order.after]
              await dbAction('data', 'update', key, { $set: { value } }, { upsert: true })
            }
          }
        } else {
          result = await changeRows(name, change)
        }
        return result
      } finally {
        // The sender reconciles from the result. A rejected edit leaves
        // peers untouched. A failed batch may have committed some rows.
        if (!result || result.changed) notify(name, result ? owner : null)
      }
    })
  }

  return { enqueue, commit, reserveProfileId, collections, pending: () => pending }
}

module.exports = { createProfileData, mergeFields, mergeOrder }
