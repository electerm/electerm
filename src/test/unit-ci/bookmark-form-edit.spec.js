const { test } = require('node:test')
const assert = require('node:assert/strict')
const connectionKeys = require('../../app/common/profile-connection-keys.json')
const { createProfileData } = require('../../app/lib/profile-data')

const original = { id: 'sparse', type: 'ssh', host: 'first.example', username: 'user', title: 'Initial' }
// The SSH form initializes these controls even when the imported row omitted them.
const displayed = {
  ...original,
  port: 22,
  authType: 'password',
  useSshAgent: true,
  connectionHoppings: [],
  color: '#0088cc',
  icon: '',
  watchers: []
}

test('renaming an imported SSH bookmark preserves the host and appearance saved by a peer', async () => {
  const { bookmarkEditFields } = await import('../../client/components/bookmark-form/common/edit-fields.js')
  const { sshFormValues } = await import('../../client/common/ssh-auth-fields.js')
  const { id, ...fields } = original
  let row = { _id: id, ...fields }
  const profile = createProfileData({
    tables: ['bookmarks'],
    notify () {},
    dbAction (name, op, query, value) {
      if (op === 'findOne') return row
      assert.equal(op, 'update')
      row = value
    }
  })
  const save = (owner, changes) => {
    const values = { ...structuredClone(displayed), ...changes }
    const submitted = sshFormValues({ getFieldsValue: () => values }, values, original)
    const patch = bookmarkEditFields(displayed, submitted, connectionKeys)
    return profile.commit(owner, 'bookmarks', { updates: [[original, { ...original, ...patch }]] })
  }

  await save(1, { host: 'second.example', port: 2222, color: '#123456' })
  await save(2, { title: 'Renamed' })
  assert.equal(row.title, 'Renamed')
  assert.equal(row.host, 'second.example')
  assert.equal(row.port, 2222)
  assert.equal(row.color, '#123456')
  assert.ok(!Object.hasOwn(row, 'watchers'))

  await save(3, { password: 'updated' })
  assert.equal(row.host, original.host)
  assert.equal(row.port, displayed.port)
  assert.equal(row.password, 'updated')
  assert.equal(row.title, 'Renamed')
  assert.equal(row.color, '#123456')
})

test('repeated form saves can revert to defaults without rewriting untouched jump hosts', async () => {
  const { bookmarkEditFields, normalizeBookmark } = await import('../../client/components/bookmark-form/common/edit-fields.js')
  const initial = normalizeBookmark({ ...displayed, connectionHoppings: [{ host: 'jump.example' }] })
  const saved = normalizeBookmark({ ...structuredClone(initial), title: 'Changed', color: '#123456' })
  assert.deepEqual(bookmarkEditFields(initial, saved, connectionKeys), { title: 'Changed', color: '#123456' })
  assert.deepEqual(bookmarkEditFields(saved, initial, connectionKeys), { title: original.title, color: displayed.color })
})
