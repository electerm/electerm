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

test('unvisited controls supply only their own values and never override edits', async () => {
  const { includeDeferredFields } = await import('../../client/components/bookmark-form/common/edit-fields.js')
  const tabs = [
    {
      fields: [
        { type: 'input', name: 'host' },
        { type: 'profileItem', name: '__profile__' },
        { type: 'sshAgent', name: 'useSshAgent' }
      ]
    },
    {
      fields: [
        { type: 'sshAlgorithms', name: '__sshAlgorithms__' },
        { type: 'sshTunnels', name: '__tunnels__' },
        { type: 'connectionHopping', name: '__hopping__' },
        { type: 'switch', name: 'enableSftp' }
      ]
    }
  ]
  const defaults = {
    host: 'old.example',
    profile: 'previous',
    useSshAgent: true,
    agentForward: false,
    cipher: ['custom'],
    sshTunnels: [],
    connectionHoppings: [],
    enableSftp: false
  }
  const edits = { host: 'new.example', profile: undefined }
  assert.deepEqual(includeDeferredFields(tabs, defaults, edits), { ...defaults, ...edits })

  const serial = [{ fields: [{ name: 'baudRate' }] }, { fields: [{ name: 'terminalBackground' }] }]
  const background = { terminalBackgroundImagePath: 'wallpaper' }
  const initial = { baudRate: 9600, terminalBackground: background, term: 'xterm', displayRaw: false, ignoreKeyboardInteractive: false }
  assert.deepEqual(includeDeferredFields(serial, initial, {}), { baudRate: 9600, terminalBackground: background })
})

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
