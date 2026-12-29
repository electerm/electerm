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
  'type', 'host', 'port', 'username', 'password', 'passphrase', 'privateKey',
  'privateKeyPath', 'authType', 'identityFiles', 'certificatePath', 'proxy',
  'connectionHoppings', 'profileId', 'baseURLAI', 'apiPathAI', 'apiKeyAI', 'proxyAI'
])

const record = value => value && typeof value === 'object' && !Array.isArray(value)

// Three-way merge. Only fields edited relative to the sender's own snapshot
// are eligible for a write. Two edits of the same field keep the committed
// value and report the collision to the second editor.
function mergeFields (before, after, current, name) {
  const merged = { ...current }
  let conflict = false
  const changedConnection = ['bookmarks', 'profiles', 'aiConfigs'].includes(name) &&
    [...connectionKeys].some(key => !equal(current[key], before[key]) && !equal(current[key], after[key]))
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (['__proto__', 'constructor', 'prototype', '_id'].includes(key)) continue
    if (name && key === 'id') continue
    const old = before[key]
    const value = after[key]
    const saved = current[key]
    if (equal(old, value) || equal(saved, value)) continue
    if (changedConnection && connectionKeys.has(key)) {
      conflict = true
    } else if (equal(old, saved)) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    } else if (name === 'bookmarkGroups' && ['bookmarkIds', 'bookmarkGroupIds'].includes(key) &&
      Array.isArray(saved) && Array.isArray(value)) {
      const order = mergeOrder(old || [], value, saved)
      merged[key] = order.value
      conflict ||= order.conflict
    } else if (key !== 'syncSetting' && record(saved) && record(value) && (old === undefined || record(old))) {
      const child = mergeFields(old || {}, value, saved)
      merged[key] = child.merged
      conflict ||= child.conflict
    } else {
      conflict = true
    }
  }
  return { merged, conflict }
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

  async function changeRows (name, { added, removed, updates, order }) {
    const inserts = new Map()
    const retained = new Set()
    let conflict = false
    let refresh = false
    // Snapshot once for bulk imports instead of decrypting the same table
    // or paying an async NeDB round trip for each of thousands of rows.
    const bulk = added.length + removed.length + updates.length > 100
      ? new Map((await dbAction(name, 'find', {})).map(row => [row._id, row]))
      : null
    const find = async id => toItem(bulk ? bulk.get(id) : await dbAction(name, 'findOne', { _id: id }))
    for (const item of removed) {
      const current = await find(item.id)
      if (!current) continue
      if (!equal(current, item)) {
        conflict = true
        retained.add(item.id)
        continue
      }
      await dbAction(name, 'remove', { _id: item.id }, {})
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
      }
    }
    for (const item of added) {
      const current = inserts.get(item.id) || await find(item.id)
      if (!current) inserts.set(item.id, item)
      else if (!equal(current, item)) conflict = true
    }
    if (inserts.size) await dbAction(name, 'insert', [...inserts.values()].map(toRow))
    if (order) {
      const query = { _id: name + ':order' }
      const saved = await dbAction('data', 'findOne', query)
      const before = order.before.filter(id => !retained.has(id))
      const { value, conflict: orderConflict } = mergeOrder(before, order.after, saved?.value || order.before)
      conflict ||= orderConflict
      refresh ||= !equal(value, order.after)
      await dbAction('data', 'update', query, { $set: { value } }, { upsert: true })
    }
    return { conflict, refresh }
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
          if (Object.keys(patch).length) await saveUserConfig(patch)
          const refresh = Object.keys(change.after).some(key => !equal(change.after[key], merged[key]))
          result = { conflict, refresh }
        } else {
          result = await changeRows(name, change)
        }
        return result.conflict
      } finally {
        // An interrupted batch may have committed some rows. Let every
        // affected renderer reconcile with disk, including the sender.
        notify(name, !result || result.refresh || result.conflict ? null : owner)
      }
    })
  }

  return { enqueue, commit, collections, pending: () => pending }
}

module.exports = { createProfileData, mergeFields, mergeOrder }
