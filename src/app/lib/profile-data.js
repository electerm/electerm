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
  const requested = new Set(after.filter(id => !known.has(id) || live.has(id)))
  const retained = before.filter(id => requested.has(id))
  if (!equal(retained, [...requested].filter(id => known.has(id)))) {
    return [...new Set([...requested, ...current.filter(id => !known.has(id))])]
  }
  // An insertion or deletion alone must keep the live relative order.
  // Anchor each run of new IDs to the surviving item just before it.
  const additions = new Map()
  let anchor = null
  for (const id of requested) {
    if (live.has(id)) anchor = id
    else {
      if (!additions.has(anchor)) additions.set(anchor, [])
      additions.get(anchor).push(id)
    }
  }
  const result = additions.get(null) || []
  for (const id of live) {
    if (known.has(id) && !requested.has(id)) continue
    result.push(id)
    for (const added of additions.get(id) || []) result.push(added)
  }
  return result
}

// The bookmark editor and monitor toggles submit a list, but each watcher
// has a stable ID. An edit to one switch must leave other changes intact.
function editWatchers (current = [], before = [], after) {
  const byId = rows => new Map(rows.map(row => [row.id, row]))
  const live = byId(current)
  const old = byId(before)
  const next = byId(after)
  const ids = applyOrder([...old.keys()], [...next.keys()], [...live.keys()])
  return ids.map(id => old.has(id)
    ? editRow('watchers', live.get(id), old.get(id), next.get(id))
    : live.get(id) || next.get(id))
}

// Host and credentials are saved together so a password cannot silently
// move to another host. Presentation edits such as title and color are independent.
const connectionKeys = new Set(require('../common/profile-connection-keys.json'))

function editRow (name, current, before, after) {
  const keys = new Set(Object.keys({ ...before, ...after }).filter(key => !equal(before[key], after[key])))
  const row = { ...current }
  if (['bookmarks', 'profiles', 'aiConfigs'].includes(name) && [...keys].some(key => connectionKeys.has(key))) {
    for (const key of connectionKeys) keys.add(key)
  }
  // The SSH form requires at least one pane. Save its validated choice
  // together so two windows cannot independently turn off both panes.
  if (name === 'bookmarks' && (keys.has('enableSsh') || keys.has('enableSftp'))) {
    keys.add('enableSsh').add('enableSftp')
  }
  // Only saveWorkspace advances the snapshot timestamp. Explicit overwrite
  // saves both fields even if unchanged locally. A rename leaves them alone.
  if (name === 'workspaces' && (keys.has('layout') || keys.has('tabsByBatch') || keys.has('updatedAt'))) {
    keys.add('layout').add('tabsByBatch')
  }
  for (const key of keys) {
    if (after[key] === undefined) {
      delete row[key]
    } else if (name === 'bookmarkGroups' && (key === 'bookmarkIds' || key === 'bookmarkGroupIds')) {
      row[key] = applyOrder(before[key] || [], after[key], current[key] || [])
    } else if (name === 'bookmarks' && key === 'watchers' &&
      [current[key], before[key], after[key]].every(list => list === undefined || (Array.isArray(list) && list.every(w => w?.id)))) {
      row[key] = editWatchers(current[key], before[key], after[key])
    } else if (key !== '__proto__') {
      row[key] = after[key]
    }
  }
  return row
}

function containsGroup (groups, child, target) {
  const seen = new Set()
  const pending = [child]
  while (pending.length) {
    const id = pending.pop()
    if (id === target) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const next of groups.get(id)?.bookmarkGroupIds || []) pending.push(next)
  }
  return false
}

function checkId (name, item) {
  const id = item?.id
  if (!id || (typeof id !== 'string' && !Number.isFinite(id)) || (item._id != null && item._id !== id)) {
    throw new Error('Invalid ' + name + ' ID')
  }
}

// Both ends of a move must use the same live tree. The previous owner may
// no longer be the one that was visible when the editor opened.
function mergeGroups (bulk, added, removed, updates) {
  const current = new Map(Array.from(bulk, ([id, row]) => [id, toItem(row)]))
  const groups = new Map(current)
  const requested = new Map()
  for (const { id } of removed) groups.delete(id)
  for (const item of added) {
    // Independent imports can both add the same folder. Like the importer,
    // keep its saved title and merge the new memberships.
    const saved = current.get(item.id)
    groups.set(item.id, saved
      ? {
          ...saved,
          title: saved.title || item.title,
          bookmarkIds: applyOrder([], item.bookmarkIds || [], saved.bookmarkIds || []),
          bookmarkGroupIds: applyOrder([], item.bookmarkGroupIds || [], saved.bookmarkGroupIds || [])
        }
      : item)
    requested.set(item.id, item)
  }
  for (const [before, after] of updates) {
    const saved = current.get(after.id)
    if (saved) groups.set(after.id, editRow('bookmarkGroups', saved, before, after))
    requested.set(after.id, after)
  }

  const parents = new Map()
  for (const group of current.values()) {
    if (!groups.has(group.id)) continue
    for (const id of group.bookmarkGroupIds || []) parents.set(id, group.id)
  }
  for (const key of ['bookmarkIds', 'bookmarkGroupIds']) {
    const detached = new Set()
    const destinations = new Map()
    const moves = new Map()
    for (const [before, after] of updates) {
      const old = new Set(before[key])
      const next = new Set(after[key])
      for (const id of old) if (!next.has(id)) detached.add(id)
      for (const id of next) {
        if (old.has(id)) continue
        destinations.set(id, after.id)
        // The editor's destination disappeared while the form was open.
        if (!groups.has(after.id)) moves.set(id, 'default')
      }
      if (key === 'bookmarkGroupIds' && before.level !== after.level) {
        if (after.level > 1) detached.add(after.id)
        else moves.set(after.id, null) // Moved to the root.
      }
    }
    for (const group of added) {
      for (const id of group[key] || []) destinations.set(id, group.id)
    }
    if (key === 'bookmarkGroupIds' && !removed.length) {
      // Imported folders can lack a level. Unlinking the old parent may
      // be the only change sent for a move to the root.
      for (const id of detached) {
        if (destinations.has(id) || !groups.has(id)) continue
        moves.set(id, null)
        const group = groups.get(id)
        if (group.level > 1) groups.set(id, { ...group, level: 1 })
      }
    }
    for (const [id, target] of destinations) {
      // Two independently valid drops can form a cycle together. Reject the
      // whole stale drop, including its source removal and level change.
      if (key === 'bookmarkGroupIds' && !added.length && !removed.length && containsGroup(groups, id, target)) return null
      if (detached.has(id) && groups.has(target)) moves.set(id, target)
    }

    // Deleting a folder transfers only its live members. A stale view can
    // miss new children and still list others that already moved elsewhere.
    if (removed.length) {
      const owners = new Map()
      for (const group of current.values()) {
        if (!groups.has(group.id)) continue
        for (const id of group[key] || []) owners.set(id, group.id)
      }
      for (const before of removed) {
        const live = new Set(current.get(before.id)?.[key])
        const known = new Set(before[key])
        for (const id of known) {
          if (!live.has(id) && destinations.has(id)) moves.set(id, owners.get(id))
        }
        for (const id of live) {
          if (!known.has(id) || destinations.has(id)) moves.set(id, parents.get(before.id) ?? 'default')
        }
        if (key === 'bookmarkGroupIds') moves.set(before.id, null)
      }
    }
    if (!moves.size) continue
    const incoming = new Map()
    for (const [child, owner] of moves) {
      if (!incoming.has(owner)) incoming.set(owner, [])
      incoming.get(owner).push(child)
    }
    for (const [id, group] of groups) {
      const kept = (group[key] || []).filter(child => !moves.has(child) || moves.get(child) === id)
      if (incoming.has(id) || kept.length !== (group[key]?.length || 0)) {
        groups.set(id, { ...group, [key]: [...new Set([...kept, ...(incoming.get(id) || [])])] })
      }
    }
  }
  const rows = [...groups.values()].filter(group => !equal(group, current.get(group.id)))
  const refresh = rows.some(row => !requested.has(row.id)) ||
    [...requested].some(([id, row]) => !equal(row, groups.get(id)))
  return { rows, refresh }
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

  async function changeRows (name, { added = [], removed = [], updates = [], order, replace, overwrite, skipExisting }) {
    if (replace) added = replace
    for (const item of [...added, ...removed]) checkId(name, item)
    for (const [before, after] of updates) {
      checkId(name, after)
      if (before.id !== after.id) throw new Error('Invalid ' + name + ' ID')
    }

    // A backup replaces the collection as it exists when this job runs.
    // Ordinary edits only touch the supplied rows, even from an older view.
    const bulk = replace || name === 'profiles' || name === 'bookmarkGroups' || updates.length + added.length > 100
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
    // A sync download supplies the intended tree directly, including any
    // reassignment of children whose former parent disappeared.
    if (name === 'bookmarkGroups' && !replace && !overwrite) {
      const merged = mergeGroups(bulk, added, removed, updates)
      if (!merged) return { changed: false, refresh: true }
      added = merged.rows
      updates = []
      refresh = merged.refresh
    }
    for (const { id } of removed) {
      if (await dbAction(name, 'remove', { _id: id }, {})) changed = true
    }

    // Only an explicit addition can create a row. An edit arriving after
    // deletion refreshes the sender without recreating the deleted item.
    for (const [before, after] of updates) {
      const current = await find(after.id)
      if (!current) {
        refresh = true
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
      if (skipExisting) {
        const fresh = added.filter(item => !bulk.has(item.id))
        refresh ||= fresh.length !== added.length
        added = fresh
      }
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
      const current = await find(item.id)
      if (equal(current, item)) continue
      // These importers skip matching IDs, including those saved by a peer
      // while the importing window's editor deferred its refresh.
      if (current && !replace && !overwrite && ['bookmarks', 'quickCommands', 'triggers'].includes(name)) {
        refresh = true
        continue
      }
      inserts.push(toRow(item))
    }
    if (inserts.length) {
      await dbAction(name, 'insert', inserts)
      changed = true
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
          if (change.patch?.syncSetting) {
            const sync = { ...current.syncSetting }
            for (const key of Object.keys(sync)) {
              if (!key.endsWith('LastSyncTime') && change.syncProviders?.some(type => key.startsWith(type))) delete sync[key]
            }
            for (const [key, value] of Object.entries(patch.syncSetting)) {
              if (value === undefined) delete sync[key]
              else sync[key] = value
            }
            patch.syncSetting = sync
          }
          let shortcutConflict
          if (change.patch?.shortcuts && Object.keys(patch.shortcuts).length) {
            const merged = { ...current.shortcuts, ...patch.shortcuts }
            // Two editors can each see the same key as available. A peer
            // may also have reset an override to its platform default.
            const taken = change.shortcutChecks?.some(({ binding, keys, defaults }) => {
              const platform = binding.slice(binding.lastIndexOf('_'))
              return defaults.some(name => name !== binding && !Object.hasOwn(merged, name)) ||
                Object.entries(merged).some(([name, value]) =>
                  name !== binding && name.endsWith(platform) && keys.includes(value))
            })
            if (taken) {
              shortcutConflict = current.shortcuts || {}
              delete patch.shortcuts
            } else patch.shortcuts = merged
          }
          const changed = Object.keys(patch).some(key => !equal(patch[key], current[key]))
          if (changed) await saveUserConfig(patch)
          result = shortcutConflict ? { changed, refresh: true, shortcutConflict } : { changed }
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

  async function restore (owner, tables, settings) {
    const entries = Object.entries(tables)
    for (const [name, rows] of entries) {
      if (!collections.has(name) || !Array.isArray(rows)) throw new Error('Invalid profile collection')
      for (const row of rows) checkId(name, row)
    }
    // Enqueue everything in this IPC turn. Even if the importing document
    // closes, peer reads and quit will wait for the final settings write.
    const writes = entries.map(([name, replace]) => commit(owner, name, { replace }))
    writes.push(commit(owner, 'config', { replace: settings }))
    const results = await Promise.allSettled(writes)
    const failed = results.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
    return { changed: results.some(result => result.value.changed) }
  }

  return { enqueue, commit, restore, collections, pending: () => pending }
}

module.exports = { createProfileData }
