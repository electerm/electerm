const { test } = require('node:test')
const assert = require('node:assert/strict')

test('protocol and layout maps load without the renderer and preserve menu order', async () => {
  const { connectionMap } = await import('../../client/common/constants/connection.ts')
  const { splitMap, splitMapDesc, splitConfig } = await import('../../client/common/constants/layout.ts')
  const protocols = ['ssh', 'telnet', 'serial', 'local', 'web', 'rdp', 'vnc', 'electerm-remote', 'ftp', 'spice']
  assert.deepEqual(Object.keys(connectionMap), protocols)
  assert.deepEqual(Object.values(connectionMap), protocols)
  assert.deepEqual(Object.keys(splitMapDesc), Object.keys(splitConfig))
  assert.deepEqual(Object.values(splitMap), Object.keys(splitConfig))
})

test('only window-specific storage keys get a slot suffix and participate in restore', async t => {
  const keys = [
    'layout', 'opened-sidebar', 'sidebar-pinned', 'left-side-bar-open',
    'pinned-quick-command-bar', 'left-sidebar-width', 'right-sidebar-width',
    'right-panel-pinned', 'cmd-history-in-right-panel', 'quick-commands-in-right-panel',
    'addPanelWidth', 'layout-splits', 'sftp-default-sort', 'expanded-keys',
    'startup-workspace', 'checked-keys', 'last-ai-chat-session-id'
  ]
  t.after(() => { delete global.window })
  for (const slot of [0, 2]) {
    global.window = { pre: { windowSlot: slot } }
    // Each renderer evaluates the storage module once with its own preload.
    const storage = await import(`../../client/common/constants/storage.ts?slot=${slot}`)
    const suffix = slot ? ':' + slot : ''
    assert.deepEqual(storage.windowStorageKeys, new Set(keys.map(key => key + suffix)))
    assert.equal(storage.layoutLsKey, 'layout' + suffix)
    assert.equal(storage.startupWorkspaceLsKey, 'startup-workspace' + suffix)
    assert.equal(storage.syncServerDataKey, 'sync-server-data')
    assert.equal(storage.connectionHoppingWarnKey, 'connectionHoppingWarnned')
  }
})

test('serial, renderer and transfer defaults load without a platform bridge', async () => {
  const serial = await import('../../client/common/constants/serial.ts')
  const { rendererTypes } = await import('../../client/common/constants/terminal.ts')
  const { instSftpKeys, transferTypeMap, fileActions } = await import('../../client/common/constants/transfer.ts')
  assert.equal(serial.commonLineEndings, serial.commonTxLineEndings)
  assert.deepEqual(serial.commonTxLineEndings.map(item => item.value), ['\r', '\n', '\r\n'])
  assert.deepEqual(Object.values(rendererTypes), ['dom', 'webGL'])
  assert.equal(new Set(instSftpKeys).size, instSftpKeys.length)
  assert.equal(transferTypeMap.compressAndDownload, 'compressAndDownload')
  assert.equal(fileActions.mergeOrOverwriteAll, 'mergeOrOverwriteAll')
})

test('sync hosts may restrict built-in providers without introducing unknown keys', async t => {
  const { allowedSyncTypes, syncTypes } = await import('../../client/common/constants/sync.ts')
  t.after(() => { delete global.window })
  global.window = { et: {} }
  const all = Object.keys(syncTypes)
  assert.deepEqual(allowedSyncTypes(), all)
  window.et.syncTypes = ['webdav', 'other', 'github', 'constructor']
  assert.deepEqual(allowedSyncTypes(), ['webdav', 'github'])
  window.et.syncTypes = ['unavailable']
  assert.deepEqual(allowedSyncTypes(), all)
})
