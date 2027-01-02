const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

let code
before(async () => {
  const input = require.resolve('../../client/components/file-transfer/transfer.tsx')
  // Exercise the real channel, FTP batching and destination path helpers.
  const real = /error-text|file-route|ftp-folder|transfer-actions|constants\/transfer|build-const|safe-join|file-read|resolve|uid|sanitize-filename|models\/transfer\.[jt]s$/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// One transfer job of the real component, keeping the paths it copies to.
function createJob (transfer, sep = '/') {
  const module = {}
  const copied = []
  const cp = async (from, to) => copied.push(to)
  const sftp = { cp }
  const history = []
  const errors = []
  const store = {
    fileTransfers: [transfer],
    addTransferHistory: item => history.push(item),
    onError: e => errors.push(e.message),
    remoteList () {},
    localList () {}
  }
  const stubs = {
    'json-deep-copy': require('json-deep-copy'),
    'lodash-es': { isFunction: f => typeof f === 'function' },
    './transfer-speed-format': () => '1KB/s',
    react: require('react'),
    nanoid: { nanoid: () => 'ID' },
    '../common/ref': {
      getSftpRef: () => ({ sftp }),
      refsTransfers: { add () {}, remove () {} },
      refsStatic: { get () {} }
    },
    '../../common/constants': {
      typeMap: { local: 'local', remote: 'remote' },
      fileOperationsMap: { cp: 'cp' },
      fileActions: { rename: 'rename' }
    }
  }
  runInNewContext(code, { module, TextEncoder, window: { store, fs: { cp }, pre: { sep } }, require: name => stubs[name] || {} })
  const Transfer = module.exports
  const job = new Transfer({ transfer: { tabId: 'tab', ...transfer }, config: { disableTransferHistory: false } })
  job.update = job.startTransfer = () => {}
  return { job, copied, sftp, history, errors }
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

test('a reconnect cannot switch the server of a queued paste or a pending conflict', async () => {
  const transfer = {
    typeFrom: 'remote',
    typeTo: 'remote',
    operation: 'cp',
    fileRoute: 'original',
    fromPath: '/src/a',
    toPath: '/dest/a',
    fromFile: { name: 'a', size: 42 }
  }
  for (const queued of [true, false]) {
    const { job, sftp, copied, errors, history } = createJob(transfer)
    sftp.account = { fileRoute: 'replacement' }
    if (queued) await job.initTransfer()
    else await job.onDecision('rename')
    assert.deepEqual(copied, [])
    assert.equal(errors.length, 1)
    assert.match(errors[0], /connection unavailable/)
    assert.equal(history.length, 1)
    assert.equal(history[0].error, errors[0])
    assert.equal(history[0].speed, undefined)
    assert.equal(history[0].fileRoute, undefined)
  }
  const { job, sftp, copied } = createJob(transfer)
  sftp.account = { fileRoute: 'original' }
  await job.onDecision('rename')
  assert.deepEqual(copied, ['/dest/a(rename-ID)'])
})

test('an open file worker reports an offline source when pasting into another local pane', async () => {
  const { job, sftp, errors, history } = createJob({
    id: 'paste',
    typeFrom: 'remote',
    typeTo: 'local',
    localTabId: 'destination',
    fileRoute: 'original',
    fromPath: '/srv/a',
    toPath: '/tmp/a'
  })
  sftp.ws = { connected: true }
  sftp.account = { fileRoute: 'original' }
  sftp.stat = async () => { throw new Error('ECONNREFUSED') }
  await job.initTransfer()
  assert.deepEqual(errors, ['ECONNREFUSED: /srv/a'])
  assert.equal(history[0].error, 'ECONNREFUSED')
})

test('staged transfers and FTP children reject a different connection in the same tab', async () => {
  for (const typeTo of ['local', 'remote']) {
    const { job, sftp } = createJob({
      typeFrom: typeTo === 'local' ? 'remote' : 'local',
      typeTo,
      fileRoute: 'original',
      fromPath: '/src/a',
      toPath: '/dest/a',
      fromFile: { name: 'a' }
    })
    sftp.account = { fileRoute: 'replacement' }
    await assert.rejects(job.transferFile(), /connection unavailable/)
    await assert.rejects(job.transferFileAsSubTransfer(job.props.transfer), /connection unavailable/)
    await assert.rejects(job.mkdir(), /connection unavailable/)
  }
})

test('an FTP folder job stays active after one file fails until its siblings finish', async () => {
  const { job } = createJob({})
  const files = ['failed', 'pending', 'next batch'].map(name => ({ file: { name }, destination: name }))
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const started = []
  job.transferFileAsSubTransfer = async ({ toPath }) => {
    started.push(toPath)
    if (toPath === 'failed') throw new Error('failed download')
    await pending
  }
  let done = false
  const result = job.transferFiles(files, 2, { typeFrom: 'remote', fromPath: '/folder' })
    .catch(err => err.message).finally(() => { done = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(done, false)
  finish()
  assert.equal(await result, 'failed download')
  assert.deepEqual(started, ['failed', 'pending'])
})

test('a late channel respects a pause or unmount after resolving a conflict', async t => {
  for (const unmount of [false, true]) {
    const { job, sftp } = createJob({
      typeFrom: 'local',
      typeTo: 'remote',
      fromPath: '/src/a',
      toPath: '/dest/a',
      fromFile: { mode: 0o600 },
      toFile: { mode: 0o644 }
    })
    job.onDecision('rename')
    const gate = Promise.withResolvers()
    const transport = { pause: t.mock.fn(), destroy: t.mock.fn() }
    sftp.upload = ({ localPath, remotePath, options }) => {
      assert.equal(localPath, '/src/a')
      assert.equal(remotePath, '/dest/a(rename-ID)')
      assert.equal(options.mode, 0o644)
      return gate.promise
    }
    const opening = job.transferFile()
    if (unmount) job.componentWillUnmount()
    else job.pause()
    gate.resolve(transport)
    await opening
    assert.equal(transport.pause.mock.callCount(), unmount ? 0 : 1)
    assert.equal(transport.destroy.mock.callCount(), unmount ? 1 : 0)
  }
})

test('a renamed FTP folder uses checked destinations and cancels before the next batch', async () => {
  const { job } = createJob({
    typeFrom: 'remote', typeTo: 'local', fromPath: '/src', toPath: '/dest', toFile: { isDirectory: true }
  })
  job.onDecision('rename')
  const paths = []
  job.mkdir = async transfer => {
    paths.push(transfer.toPath)
    return true
  }
  job.list = async () => [{ name: 'file?', size: 1 }, { name: 'large', size: 5000000 }, { name: 'folder', isDirectory: true }]
  job.transferFileAsSubTransfer = async transfer => {
    paths.push(transfer.fromPath, transfer.toPath)
    job.componentWillUnmount()
  }
  await job.transferFolderRecursive()
  assert.deepEqual(paths, ['/dest(rename-ID)', '/src/file?', '/dest(rename-ID)/file_'])
})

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

test('trailing dots belong to the name when there is no extension', async () => {
  for (const type of ['local', 'remote']) {
    for (const name of ['notes.', 'notes...', '.env.']) {
      const path = '/srv/' + name
      assert.equal(await pasteCopy(type, path), path + '(rename-ID)')
      assert.equal(renameOnConflict(type, path), path + '(rename-ID)')
    }
  }
})

test('the tag and extension fit within 255 bytes on paste and conflict rename', async () => {
  const suffix = '(rename-ID).txt'
  const budget = 255 - Buffer.byteLength(suffix)
  const stem = 'what?' + 'a'.repeat(budget - 5)
  for (const type of ['local', 'remote']) {
    for (const extra of ['', 'x']) {
      const path = '/srv/' + stem + extra + '.txt'
      assert.equal(await pasteCopy(type, path), '/srv/' + stem + suffix)
      assert.equal(renameOnConflict(type, path), '/srv/' + stem + suffix)
    }
  }
})

test('shortening keeps whole UTF-8 characters and the full tag', async () => {
  const suffix = '(rename-ID).txt'
  const stem = '中'.repeat(Math.floor((255 - Buffer.byteLength(suffix)) / 3))
  const path = '/srv/' + stem + '😀.txt'
  assert.equal(await pasteCopy('remote', path), '/srv/' + stem + suffix)
  const hidden = '.' + '😀'.repeat(63)
  const copy = await pasteCopy('local', '/srv/' + hidden)
  const count = Math.floor((255 - Buffer.byteLength('.(rename-ID)')) / 4)
  assert.equal(copy, '/srv/.' + '😀'.repeat(count) + '(rename-ID)')
})

test('an extension too long to keep with the stem cannot displace the tag', async () => {
  const name = 'a.' + 'x'.repeat(253)
  const copy = await pasteCopy('remote', '/srv/' + name)
  assert.equal(copy, '/srv/' + name.slice(0, 255 - '(rename-ID)'.length) + '(rename-ID)')
})
