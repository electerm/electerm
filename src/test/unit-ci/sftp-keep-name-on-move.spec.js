const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

let code
before(async () => {
  const input = require.resolve('../../client/components/sftp/file-item.tsx')
  // keep the real helpers that choose the destination path
  const real = /file-transfers|constants\/transfer|build-const|file-read|resolve|sanitize-filename|safe-join|drop-route|drop-target-path/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// A row of the real component in a pane of one side, keeping the jobs it queues.
function createRow (type, { dir = '/srv', sep = '/', clip } = {}) {
  const module = {}
  const jobs = []
  const uid = () => 'ID'
  const stubs = {
    react: require('react'),
    '../../common/uid': uid,
    '../../common/uid.ts': uid,
    '../../common/clipboard': { readClipboard: () => clip },
    '../../common/constants': {
      typeMap: { local: 'local', remote: 'remote' },
      fileOperationsMap: { cp: 'cp', mv: 'mv' }
    },
    './transfer-common': { createTransferProps: () => ({}) }
  }
  runInNewContext(code, { module, TextEncoder, window: { pre: { sep }, store: {} }, require: name => stubs[name] || {} })
  const Row = module.exports
  const row = new Row({
    file: { type },
    tab: { id: 'a' },
    localPath: dir,
    remotePath: dir,
    addTransferList: list => jobs.push(...list)
  })
  return { row, jobs }
}

// paste the copied or cut path into the folder dir
async function paste (from, to, path, dir, sep) {
  const { row, jobs } = createRow(to, { dir, sep, clip: (from === 'remote' ? 'remote:' : '') + path })
  await row.onPaste()
  return jobs[0].toPath
}

// drag /srv/<name> onto the folder /srv/old of the same pane
async function drag (type, name) {
  const { row, jobs } = createRow(type)
  const file = { type, path: '/srv', name, id: '1', tabId: 'a' }
  await row.onDropFile([file], { type, path: '/srv', name: 'old', id: '2', isDirectory: true })
  return jobs[0].toPath
}

test('a copy or move on the same side keeps the name of the entry', async () => {
  for (const type of ['local', 'remote']) {
    for (const name of ['log 10:00.txt', 'aux.c', 'by\\x2duuid.swap', 'what?.md', 'notes.']) {
      assert.equal(await paste(type, type, '/srv/' + name, '/srv'), '/srv/' + name)
      assert.equal(await drag(type, name), '/srv/old/' + name)
    }
  }
})

test('uploads, downloads and anything going to Windows are still cleaned', async () => {
  assert.equal(await paste('local', 'remote', '/home/me/a:b', '/srv'), '/srv/a_b')
  assert.equal(await paste('remote', 'local', '/srv/a:b', '/home/me'), '/home/me/a_b')
  assert.equal(await paste('remote', 'remote', '/C:/tmp/aux.c', '/C:/Users'), '/C:/Users/_aux.c')
  assert.equal(await paste('local', 'local', 'C:\\tmp\\aux.c', 'D:\\', '\\'), 'D:\\_aux.c')
})

test('a name that could leave the folder is still cleaned', async () => {
  for (const [name, safe] of [['..', 'unnamed'], ['.', 'unnamed'], ['../x', '.._x'], ['..\\x', '.._x']]) {
    assert.equal(await drag('remote', name), '/srv/old/' + safe)
  }
  assert.equal(await paste('remote', 'remote', '/srv/dir/', '/srv/old'), '/srv/old/unnamed')
})
