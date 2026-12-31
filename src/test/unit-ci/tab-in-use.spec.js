const { test } = require('node:test')
const assert = require('node:assert/strict')

test('only tabs with a live session or a file transfer are in use', async t => {
  global.window = { et: {}, pre: { isWin: true } }
  t.after(() => { delete global.window })
  const { isTabInUse } = await import('../../client/common/tab-in-use.js')
  const cases = [
    ['connected', { status: 'success' }, true],
    ['connecting', { status: 'processing' }, false],
    ['dropped', { status: 'error' }, false],
    ['dropped, still transferring', { status: 'error', isTransporting: true }, true],
    ['ssh reconnecting, SFTP flag kept from before', { status: 'processing', sftpCreated: true }, false],
    ['FTP connected', { type: 'ftp', status: 'processing', sftpCreated: true }, true],
    ['FTP connecting', { type: 'ftp', status: 'processing' }, false],
    ['FTP offline', { type: 'ftp', status: 'error', sftpCreated: true }, false],
    ['SFTP only', { enableSsh: false, status: 'success' }, true],
    ['external RDP client', { type: 'rdp', nativeRdp: true, status: 'success' }, false],
    ['built-in RDP', { type: 'rdp', status: 'success' }, true]
  ]
  for (const [name, tab, expected] of cases) {
    assert.equal(isTabInUse(tab), expected, name)
  }
})
