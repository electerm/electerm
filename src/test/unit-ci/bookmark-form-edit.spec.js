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

test('editing a color-only bookmark preserves its marker and allows choosing the group icon', async () => {
  const { createBaseInitValues } = await import('../../client/components/bookmark-form/common/init-values.ts')
  const { bookmarkEditFields } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
  const group = { id: 'servers', bookmarkIds: ['saved', 7], icon: 'icon:cloud' }
  const bookmarkGroups = [group]
  const formData = { id: 'saved', color: '#123456', icon: '' }
  const initial = createBaseInitValues({ formData, bookmarkGroups }, 'ssh')
  assert.equal(initial.icon, '')
  assert.equal(initial.color, formData.color)
  assert.deepEqual(bookmarkEditFields(initial, { ...initial, icon: group.icon }, connectionKeys), { icon: group.icon })

  const local = createBaseInitValues({ formData: { id: 7, color: '#abcdef' }, bookmarkGroups }, 'local')
  assert.equal(local.icon, undefined)
  assert.equal(local.color, '#abcdef')
})

test('new bookmarks inherit the group icon unless the draft already has an icon', async () => {
  const { createBaseInitValues } = await import('../../client/components/bookmark-form/common/init-values.ts')
  const { newBookmarkIdPrefix } = await import('../../client/common/constants/bookmark.ts')
  const group = { id: 'servers', bookmarkIds: [], icon: 'icon:cloud' }
  const props = { bookmarkGroups: [group], currentBookmarkGroupId: group.id }
  const formData = { id: newBookmarkIdPrefix + ':1' }
  assert.equal(createBaseInitValues({ ...props, formData }, 'ssh').icon, group.icon)
  const custom = { ...formData, icon: 'icon:ubuntu' }
  assert.equal(createBaseInitValues({ ...props, formData: custom }, 'ssh').icon, custom.icon)
})

test('unmounted controls keep composite settings, skip conditional fields and respect cleared values', async () => {
  const { includeDeferredFields } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
  const tabs = [{
    fields: [
      { type: 'execSettings' },
      { type: 'input', name: 'port', showWhen: () => true },
      { type: 'input', name: 'title' }
    ]
  }]
  const defaults = { execLinux: 'sh', execLinuxArgs: ['-l'], title: 'initial', port: 22, unrelated: true }
  const submitted = { execLinux: undefined, title: '' }
  assert.deepEqual(includeDeferredFields(tabs, defaults, submitted), {
    execLinux: undefined, execLinuxArgs: ['-l'], title: ''
  })
  assert.equal(Object.hasOwn(submitted, 'execLinuxArgs'), false)
})

test('unvisited controls supply only their own values and never override edits', async () => {
  const { includeDeferredFields } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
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
  const { bookmarkEditFields } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
  const { sshFormValues } = await import('../../client/common/ssh-auth-fields.ts')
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
  const { bookmarkEditFields, normalizeBookmark } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
  const initial = normalizeBookmark({ ...displayed, connectionHoppings: [{ host: 'jump.example' }] })
  const saved = normalizeBookmark({ ...structuredClone(initial), title: 'Changed', color: '#123456' })
  assert.deepEqual(bookmarkEditFields(initial, saved, connectionKeys), { title: 'Changed', color: '#123456' })
  assert.deepEqual(bookmarkEditFields(saved, initial, connectionKeys), { title: original.title, color: displayed.color })
})

test('saving a bookmark updates only changed group memberships and preserves ID types', async () => {
  const { assignBookmarkGroup } = await import('../../client/components/bookmark-form/common/edit-fields.ts')
  const selected = { id: 7, bookmarkIds: [1, 1] }
  const previous = { id: '7', bookmarkIds: ['1', 1, '1'] }
  const untouched = { id: 'default', bookmarkIds: [2] }
  const originalIds = untouched.bookmarkIds
  const rows = [previous, selected, untouched]
  const createDefault = () => ({ id: 'default', bookmarkIds: [] })
  assignBookmarkGroup(rows, '1', 7, createDefault)
  assert.deepEqual(selected.bookmarkIds, ['1', 1])
  assert.deepEqual(previous.bookmarkIds, [1])
  assert.equal(untouched.bookmarkIds, originalIds)
  const saved = selected.bookmarkIds
  assignBookmarkGroup(rows, '1', 7, createDefault)
  assert.equal(selected.bookmarkIds, saved)
  assignBookmarkGroup(rows, '1', 'removed', createDefault)
  assert.deepEqual(untouched.bookmarkIds, ['1', 2])
  assert.deepEqual(selected.bookmarkIds, [1])
  const empty = []
  assignBookmarkGroup(empty, '1', 7, createDefault)
  assignBookmarkGroup(empty, 1, 7, createDefault)
  assert.deepEqual(empty, [{ id: 'default', bookmarkIds: [1, '1'] }])
})
