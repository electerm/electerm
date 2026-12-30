/**
 * set/get app last state
 */

const { dbAction } = require('./db')
const log = require('../common/log')

// NeDB compacts each table on its own write queue.
const set = (key, value) => {
  return dbAction('lastStates', 'update', {
    _id: key
  }, {
    _id: key,
    value
  }, {
    upsert: true
  })
}

// Callers that must distinguish a missing setting from a failed read use read().
const read = async (key) => {
  const res = await dbAction('lastStates', 'findOne', { _id: key })
  return res ? res.value : null
}

const get = key => read(key).catch(e => {
  log.error(e)
  log.error('last state get error')
  return null
})

const clear = (key) => {
  const q = key
    ? { _id: key }
    : {}
  return dbAction('lastStates', 'remove', q)
}

module.exports = {
  set,
  get,
  read,
  clear
}
