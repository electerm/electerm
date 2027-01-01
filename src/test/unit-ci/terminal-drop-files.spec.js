const { test } = require('node:test')
const assert = require('node:assert/strict')

test('terminal drops resolve every SFTP selection and preserve the side', async () => {
  const { terminalDropFiles } = await import('../../client/common/terminal-drop-uploads.ts')
  const remote = { name: 'one.txt', path: '/home', type: 'remote' }
  const local = { name: 'two.txt', path: '/tmp', type: 'local' }
  const one = { path: '/home/one.txt', isRemote: true }
  assert.deepEqual(terminalDropFiles(JSON.stringify(remote)), [one])
  assert.deepEqual(terminalDropFiles('{"name":"one.txt","path":"/home"}'), [one])
  assert.deepEqual(terminalDropFiles(JSON.stringify([remote, local])), [
    one, { path: '/tmp/two.txt', isRemote: false }
  ])
  for (const payload of ['[', 'null', '[]', '{"id":"tab"}', JSON.stringify([remote, {}])]) {
    assert.deepEqual(terminalDropFiles(payload), [])
  }
})

test('remote paths are never offered as local upload sources', async () => {
  const { terminalDropOptions } = await import('../../client/common/terminal-drop-uploads.ts')
  for (const serial of [true, false]) {
    const options = terminalDropOptions(key => key, serial, true)
    assert.deepEqual(options.map(o => o.value), ['inputOnly'])
    assert.ok(terminalDropOptions(key => key, serial).length > 1)
  }
})

test('a remote basename cannot turn its parent directory into a Windows path', async () => {
  const { terminalDropFiles } = await import('../../client/common/terminal-drop-uploads.ts')
  for (const name of ['a:b.txt', 'a\\b.txt']) {
    const file = { name, path: '/tmp/exports', type: 'remote' }
    const [drop] = terminalDropFiles(JSON.stringify([file]))
    assert.equal(drop.path, '/tmp/exports/' + name)
  }
})
