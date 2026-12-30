const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

let code
before(async () => {
  const input = require.resolve('../../client/components/file-transfer/transfer.jsx')
  // keep the real path helpers that build the name of the copy
  const real = /file-read|resolve|uid/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// One transfer job of the real component, keeping the paths it copies to.
function createJob (transfer, sep = '/') {
  const module = {}
  const copied = []
  const cp = async (from, to) => copied.push(to)
  const stubs = {
    react: require('react'),
    nanoid: { nanoid: () => 'ID' },
    '../common/ref': { refs: { get: () => ({ sftp: { cp } }) }, refsTransfers: { add () {} } },
    '../../common/constants': {
      typeMap: { local: 'local', remote: 'remote' },
      fileOperationsMap: { cp: 'cp' },
      fileActions: { rename: 'rename' }
    }
  }
  runInNewContext(code, { module, window: { fs: { cp }, pre: { sep } }, require: name => stubs[name] || {} })
  const Transfer = module.exports
  const job = new Transfer({ transfer: { tabId: 'tab', ...transfer } })
  job.update = job.onEnd = job.startTransfer = () => {}
  return { job, copied }
}

// copy an entry and paste it into the folder it is in
async function pasteCopy (type, path, sep) {
  const { job, copied } = createJob({ typeFrom: type, typeTo: type, fromPath: path, toPath: path, operation: 'cp' }, sep)
  await job.mvOrCp()
  return copied[0]
}

// press "Rename" when the upload or download target exists
function renameOnConflict (typeTo, toPath, sep) {
  const typeFrom = typeTo === 'local' ? 'remote' : 'local'
  const { job } = createJob({ typeFrom, typeTo, toPath }, sep)
  job.onDecision('rename')
  return job.newPath
}

test('a pasted copy of .bashrc or .env keeps its name and leading dot', async () => {
  for (const type of ['local', 'remote']) {
    assert.equal(await pasteCopy(type, '/home/me/.bashrc'), '/home/me/.bashrc(rename-ID)')
    assert.equal(await pasteCopy(type, '/home/me/.env'), '/home/me/.env(rename-ID)')
  }
})

test('Rename on a name conflict keeps a dot file or dot folder name', () => {
  for (const type of ['local', 'remote']) {
    assert.equal(renameOnConflict(type, '/home/me/.gitignore'), '/home/me/.gitignore(rename-ID)')
    assert.equal(renameOnConflict(type, '/home/me/.ssh'), '/home/me/.ssh(rename-ID)')
  }
  assert.equal(renameOnConflict('local', 'C:\\Users\\me\\.gitconfig', '\\'), 'C:\\Users\\me\\.gitconfig(rename-ID)')
})

test('other names are tagged as before', async () => {
  for (const [name, expected] of [
    ['file.txt', 'file(rename-ID).txt'],
    ['archive.tar.gz', 'archive.tar(rename-ID).gz'],
    ['.env.local', '.env(rename-ID).local'],
    ['Makefile', 'Makefile(rename-ID)']
  ]) {
    assert.equal(await pasteCopy('remote', '/srv/v1.2/' + name), '/srv/v1.2/' + expected)
  }
})
