const { test } = require('node:test')
const { EventEmitter } = require('node:events')
const { registerHooks } = require('node:module')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const fsHook = registerHooks({
  resolve (specifier, context, nextResolve) {
    return nextResolve(specifier === 'original-fs' ? 'node:fs' : specifier, context)
  }
})
const { downloadSftpFolder } = require('../../app/server/sftp-folder-download')
fsHook.deregister()

async function fixture (t) {
  const base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sftp-tree-'))
  t.after(() => fs.promises.rm(base, { force: true, recursive: true }))
  const destination = path.join(base, 'out')
  const tree = new Map()
  const contents = new Map()
  const links = new Map()
  const directories = new Map()
  const openedFiles = new Map()
  const attrs = { mode: 0o040755, isDirectory: () => true }
  const sftp = Object.assign(new EventEmitter(), {
    readable: true,
    outgoing: { state: 'open' },
    lstat (p, cb) { cb(null, attrs) },
    realpath (p, cb) { cb(null, links.get(p) ?? p) },
    stat (p, cb) {
      if (tree.has(p)) return cb(null, attrs)
      if (contents.has(p)) return cb(null, { mode: 0o100644, size: contents.get(p).length })
      cb(new Error('No such file'))
    },
    opendir (p, cb) {
      const handle = Buffer.from(p)
      directories.set(handle, [tree.get(p)])
      cb(null, handle)
    },
    readdir (handle, cb) {
      const pages = directories.get(handle)
      if (pages.length) return cb(null, pages.shift())
      cb(Object.assign(new Error('EOF'), { code: 1 }))
    },
    open (p, flags, cb) {
      const handle = Buffer.from(p)
      openedFiles.set(handle, contents.get(p))
      cb(null, handle)
    },
    read (handle, buffer, offset, len, position, cb) {
      const data = openedFiles.get(handle)
      const count = Math.max(0, Math.min(len, data.length - position))
      if (count) data.copy(buffer, offset, position, position + count)
      cb(null, count)
    },
    close (handle, cb) {
      assert.ok(directories.delete(handle) || openedFiles.delete(handle))
      cb(null)
    }
  })
  function file (name, content, parent = '/root') {
    const data = Buffer.from(content)
    contents.set(parent + '/' + name, data)
    return { filename: name, attrs: { mode: 0o100644, size: data.length } }
  }
  const dir = filename => ({ filename, attrs })
  function link (filename, target, parent = '/root') {
    links.set(parent + '/' + filename, target)
    return { filename, attrs: { mode: 0o120777 } }
  }
  return { base, destination, sftp, file, dir, link, tree, download: opts => downloadSftpFolder(sftp, '/root', destination, opts) }
}

test('merges a tree, preserves unrelated files and reports copied bytes once', async t => {
  const { destination, file, dir, tree, download } = await fixture(t)
  tree.set('/root', [file('old.txt', 'new'), dir('sub')])
  tree.set('/root/sub', [file('nested', 'value', '/root/sub'), dir('empty')])
  tree.set('/root/sub/empty', [])
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'old.txt'), 'original')
  await fs.promises.writeFile(path.join(destination, 'untouched'), 'keep')
  const progress = []
  assert.equal(await download({ onProgress: (bytes, total) => progress.push([bytes, total]) }), 8)
  assert.deepEqual(progress, [[3, 8], [8, 8]])
  assert.deepEqual(await fs.promises.readdir(path.join(destination, 'sub/empty')), [])
  for (const [name, data] of [['old.txt', 'new'], ['untouched', 'keep'], ['sub/nested', 'value']]) {
    assert.equal(await fs.promises.readFile(path.join(destination, name), 'utf8'), data)
  }
})

test('restores advertised file permissions after applying the local umask', async t => {
  const { destination, tree, file, download } = await fixture(t)
  const entry = file('shared', 'data')
  entry.attrs.mode = 0o100664
  tree.set('/root', [entry])
  const chmod = t.mock.method(fs.promises, 'chmod')
  const previous = process.umask(0o077)
  try {
    await download()
  } finally {
    process.umask(previous)
  }
  assert.equal(chmod.mock.calls[0].arguments[1], 0o664)
  if (process.platform !== 'win32') {
    assert.equal((await fs.promises.stat(path.join(destination, 'shared'))).mode & 0o777, 0o664)
  }
})

test('rejects names mapped to the same destination before copying either file', async t => {
  const { tree, file, destination, download } = await fixture(t)
  tree.set('/root', [file('a:b', 'first'), file('a_b', 'second')])
  await assert.rejects(download(), /Duplicate destination/)
  assert.equal(fs.existsSync(path.join(destination, 'a_b')), false)
})

test('propagates a failed mkdir even for an empty tree', async t => {
  const { tree, destination, download } = await fixture(t)
  tree.set('/root', [])
  await fs.promises.writeFile(destination, 'file')
  await assert.rejects(download(), /not a directory/)
})

test('does not traverse an existing local directory link', async t => {
  const { tree, base, destination, download, dir } = await fixture(t)
  const other = path.join(base, 'other')
  await fs.promises.mkdir(other)
  await fs.promises.mkdir(destination)
  await fs.promises.symlink(other, path.join(destination, 'sub'), 'junction')
  tree.set('/root', [dir('sub')])
  tree.set('/root/sub', [dir('empty')])
  tree.set('/root/sub/empty', [])
  await assert.rejects(download(), /not a directory/)
  assert.deepEqual(await fs.promises.readdir(other), [])
})

test('downloads linked files and directories under their link names', async t => {
  const { destination, file, link, tree, download } = await fixture(t)
  tree.set('/root', [file('original', 'file'), link('alias', '/root/original'), link('sub', '/other')])
  tree.set('/other', [file('nested', 'data', '/other')])
  assert.equal(await download(), 12)
  assert.equal(await fs.promises.readFile(path.join(destination, 'alias'), 'utf8'), 'file')
  assert.ok((await fs.promises.lstat(path.join(destination, 'alias'))).isFile())
  assert.equal(await fs.promises.readFile(path.join(destination, 'sub/nested'), 'utf8'), 'data')
  assert.ok((await fs.promises.lstat(path.join(destination, 'sub'))).isDirectory())
})

test('reports broken links and directory cycles and continues with other entries', async t => {
  const { destination, file, dir, link, tree, download } = await fixture(t)
  tree.set('/root', [link('broken', '/missing'), dir('sub'), file('keep', 'content')])
  tree.set('/root/sub', [link('loop', '/root', '/root/sub'), file('nested', 'data', '/root/sub')])
  const warnings = []
  assert.equal(await download({ onWarning: warning => warnings.push(warning) }), 11)
  assert.deepEqual(warnings, ['/root/broken: No such file', '/root/sub/loop: Directory symlink cycle'])
  assert.deepEqual(await fs.promises.readdir(destination), ['keep', 'sub'])
  assert.deepEqual(await fs.promises.readdir(path.join(destination, 'sub')), ['nested'])
})

test('a failed symlink read keeps the previous local file and downloads its siblings', async t => {
  const { destination, file, link, sftp, tree, download } = await fixture(t)
  file('unreadable', Buffer.alloc(40 * 1024), '/other')
  tree.set('/root', [link('alias', '/other/unreadable'), file('keep', 'content')])
  const read = sftp.read
  sftp.read = (handle, buffer, offset, length, position, cb) => {
    if (handle.toString() === '/other/unreadable' && position > 0) return cb(new Error('Permission denied'))
    read(handle, buffer, offset, length, position, cb)
  }
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'alias'), 'previous')
  const warnings = []
  assert.equal(await download({ onWarning: warning => warnings.push(warning) }), 7)
  assert.deepEqual(warnings, ['/root/alias: Permission denied'])
  assert.deepEqual(await fs.promises.readdir(destination), ['alias', 'keep'])
  assert.equal(await fs.promises.readFile(path.join(destination, 'alias'), 'utf8'), 'previous')
  assert.equal(await fs.promises.readFile(path.join(destination, 'keep'), 'utf8'), 'content')
})

test('aborting a file leaves its previous contents and removes staging files', async t => {
  const { tree, destination, download, file } = await fixture(t)
  tree.set('/root', [file('keep', 'new')])
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'keep'), 'old')
  const controller = new AbortController()
  await assert.rejects(download({
    signal: controller.signal,
    onProgress () { controller.abort() }
  }), { name: 'AbortError' })
  assert.deepEqual(await fs.promises.readdir(destination), ['keep'])
  assert.equal(await fs.promises.readFile(path.join(destination, 'keep'), 'utf8'), 'old')
})

test('resolves missing type bits with lstat when longname is only the filename', async t => {
  const { sftp, tree, file, destination, download } = await fixture(t)
  const entry = file('directory-looking', 'bytes')
  const attrs = entry.attrs
  entry.attrs = { size: attrs.size }
  entry.longname = entry.filename
  const rootStat = sftp.lstat
  sftp.lstat = (p, cb) => p === '/root' ? rootStat(p, cb) : cb(null, attrs)
  tree.set('/root', [entry])
  await download()
  assert.equal(await fs.promises.readFile(path.join(destination, entry.filename), 'utf8'), 'bytes')
})

test('copies a literal backslash in a POSIX filename and rejects a server-side separator', async t => {
  const { sftp, tree, file, download, destination } = await fixture(t)
  const name = 'a\\b'
  tree.set('/root', [file(name, 'one')])
  sftp.realpath = (p, cb) => cb(null, p)
  await download()
  assert.equal(await fs.promises.readFile(path.join(destination, 'a_b'), 'utf8'), 'one')
  tree.set('/root', [file(name, 'two')])
  sftp.realpath = (p, cb) => cb(null, p.replace('\\', '/'))
  await assert.rejects(download(), /Invalid SFTP entry/)
  assert.equal(await fs.promises.readFile(path.join(destination, 'a_b'), 'utf8'), 'one')
})

for (const [first, second] of [['A', 'a'], ['é', 'e\u0301']]) {
  test(`uses destination filesystem alias semantics for ${first} and ${second}`, async t => {
    const { base, destination, sftp, tree, file, download } = await fixture(t)
    const tracking = trackSiblingReads(sftp)
    await fs.promises.writeFile(path.join(base, first), 'probe')
    tree.set('/root', [file(first, 'one'), file(second, 'two')])
    if (fs.existsSync(path.join(base, second))) {
      await assert.rejects(download(), /Duplicate destination/)
    } else {
      await download()
      assert.equal(await fs.promises.readFile(path.join(destination, second), 'utf8'), 'two')
    }
    assert.equal(tracking.peak, 2)
    assert.equal(tracking.files.size, 0)
    assert.equal(await fs.promises.readFile(path.join(destination, first), 'utf8'), 'one')
  })
}

test('resolves a selected directory with missing LSTAT type from its parent listing', async t => {
  const { sftp, tree, destination, link, file } = await fixture(t)
  const seen = []
  sftp.lstat = (p, cb) => {
    seen.push(p)
    cb(null, { mode: 0o755, isDirectory: () => false })
  }
  tree.set('/', [{ filename: 'root', attrs: {}, longname: 'drwxr-xr-x 2 user group 0 Jan 1 root' }])
  tree.set('/root', [])
  assert.equal(await downloadSftpFolder(sftp, '/root/', destination), 0)
  assert.deepEqual(seen, ['/root'])
  assert.equal((await fs.promises.lstat(destination)).isDirectory(), true)
  const symlink = link('root', '/linked', '')
  tree.set('/', [{ ...symlink, attrs: {}, longname: 'lrwxr-xr-x 1 user group 0 Jan 1 root' }])
  tree.set('/linked', [file('content', 'test', '/linked')])
  assert.equal(await downloadSftpFolder(sftp, '/root/', destination), 4)
  assert.equal(await fs.promises.readFile(path.join(destination, 'content'), 'utf8'), 'test')
  file('file', 'data', '')
  link('root', '/file', '')
  await assert.rejects(downloadSftpFolder(sftp, '/root/', destination), /Source is not a directory/)
})

test('lists the filesystem root without type bits or a parent listing entry', async t => {
  const { sftp, tree, destination } = await fixture(t)
  sftp.lstat = (p, cb) => cb(null, { mode: undefined })
  tree.set('/', [])
  assert.equal(await downloadSftpFolder(sftp, '/', destination), 0)
})

test('accepts different mounted directories whose root inodes coincide', async t => {
  const { tree, destination, dir, download } = await fixture(t)
  tree.set('/root', [dir('first'), dir('second')])
  tree.set('/root/first', [])
  tree.set('/root/second', [])
  await fs.promises.mkdir(destination)
  const mounts = new Map()
  for (const name of ['first', 'second']) {
    const target = path.join(destination, name)
    await fs.promises.mkdir(target)
    mounts.set(target, mounts.size + 1)
  }
  const lstat = fs.promises.lstat
  t.mock.method(fs.promises, 'lstat', async (p, opts) => {
    const metadata = await lstat(p, opts)
    if (opts?.bigint && mounts.has(p)) Object.assign(metadata, { dev: BigInt(mounts.get(p)), ino: 2n })
    return metadata
  })
  assert.equal(await download(), 0)
})

test('folder download can identify the source from READDIR when LSTAT is unsupported', async t => {
  const { sftp, tree, destination } = await fixture(t)
  const unsupported = Object.assign(new Error('Unsupported'), { code: 8 })
  sftp.lstat = (p, cb) => cb(unsupported)
  tree.set('/', [{ filename: 'root', longname: 'drwxr-xr-x 0 0 root' }])
  tree.set('/root', [])
  assert.equal(await downloadSftpFolder(sftp, '/root', destination), 0)
  sftp.lstat = (p, cb) => cb(Object.assign(new Error('Denied'), { code: 3 }))
  assert.equal(await downloadSftpFolder(sftp, '/root', destination), 0)
  for (const [source, canonical] of [['/C:', '/C:'], ['/C:/', '/C:'], ['C:/', 'C:/']]) {
    const listed = []
    sftp.opendir = (p, cb) => {
      listed.push(p)
      cb(null, Buffer.from(p))
    }
    sftp.readdir = (handle, cb) => cb(Object.assign(new Error('EOF'), { code: 1 }))
    sftp.close = (handle, cb) => cb(null)
    assert.equal(await downloadSftpFolder(sftp, source, destination), 0)
    assert.deepEqual(listed, [canonical])
  }
  await assert.rejects(downloadSftpFolder(sftp, '/root', destination), /Denied/)
})

function serveLargeFile (sftp, contents) {
  const handle = Buffer.from('one handle')
  const reads = { open: 0, close: 0, pending: 0, peak: 0 }
  sftp.open = (p, flags, cb) => { reads.open++; cb(null, handle) }
  const closeDirectory = sftp.close
  sftp.close = (h, cb) => {
    if (h !== handle) return closeDirectory(h, cb)
    reads.close++
    cb(null)
  }
  sftp.read = (h, buf, offset, len, position, cb) => {
    assert.equal(h, handle)
    reads.peak = Math.max(++reads.pending, reads.peak)
    setImmediate(() => {
      reads.pending--
      const n = Math.max(0, Math.min(contents.length - position, len, 12347))
      if (n) contents.copy(buf, offset, position, position + n)
      cb(null, n)
    })
  }
  return reads
}

test('pipelines bounded positional SFTP reads on one handle and assembles short reads in order', async t => {
  const { sftp, tree, file, destination, download } = await fixture(t)
  const data = Buffer.alloc(3 * 1024 * 1024 + 17)
  for (let i = 0; i < data.length; i++) data[i] = (i * 19) % 251
  tree.set('/root', [file('large', data)])
  const reads = serveLargeFile(sftp, data)
  assert.equal(await download(), data.length)
  assert.equal(reads.open, 1)
  assert.equal(reads.close, 1)
  assert.ok(reads.peak > 1 && reads.peak <= 64)
  assert.deepEqual(await fs.promises.readFile(path.join(destination, 'large')), data)
})

for (const length of [4, 100000]) {
  for (const delta of [-1, 1]) {
    test(`a ${length}-byte file changing size by ${delta} leaves the old destination intact`, async t => {
      const { sftp, tree, file, destination, download } = await fixture(t)
      const data = Buffer.alloc(length)
      const entry = file('changing', data)
      entry.attrs.size += delta
      tree.set('/root', [entry])
      serveLargeFile(sftp, data)
      await fs.promises.mkdir(destination)
      await fs.promises.writeFile(path.join(destination, 'changing'), 'old')
      await assert.rejects(download(), /changed size/)
      assert.deepEqual(await fs.promises.readdir(destination), ['changing'])
      assert.equal(await fs.promises.readFile(path.join(destination, 'changing'), 'utf8'), 'old')
    })
  }
}

test('aborting a pending window closes the handle without waiting for remote READ replies', async t => {
  const { sftp, tree, file, destination, download } = await fixture(t)
  const data = Buffer.alloc(150000)
  tree.set('/root', [file('pending', data)])
  const reads = serveLargeFile(sftp, data)
  const controller = new AbortController()
  const replies = []
  sftp.read = (h, buf, off, len, pos, cb) => {
    replies.push(cb)
    if (replies.length === 2) setImmediate(() => controller.abort())
  }
  await assert.rejects(download({ signal: controller.signal }), { name: 'AbortError' })
  assert.equal(reads.close, 1)
  assert.deepEqual(await fs.promises.readdir(destination), [])
  // SFTP may deliver outstanding callbacks after closing the handle.
  for (const reply of replies) reply(new Error('Handle closed'))
})

test('pauses between listing pages and reads past a filtered dot-only page', async t => {
  const { sftp, file, destination, download } = await fixture(t)
  let resume
  let paused
  let pages = 0
  let enteredPause
  const waiting = new Promise(resolve => { enteredPause = resolve })
  sftp.readdir = (handle, cb) => {
    switch (++pages) {
      case 1:
        paused = new Promise(resolve => { resume = resolve })
        return cb(null, [])
      case 2:
        return cb(null, [file('later', 'bytes')])
      default:
        return cb(Object.assign(new Error('EOF'), { code: 1 }))
    }
  }
  const result = download({
    waitIfPaused () {
      if (paused) enteredPause()
      return paused
    }
  })
  await waiting
  assert.equal(pages, 1)
  resume()
  assert.equal(await result, 5)
  assert.equal(pages, 3)
  assert.equal(await fs.promises.readFile(path.join(destination, 'later'), 'utf8'), 'bytes')
})

for (const pending of ['lstat', 'opendir', 'readdir', 'realpath']) {
  test(`cancellation releases a pending ${pending} without continuing the directory scan`, async t => {
    const { sftp, tree, file, destination, download } = await fixture(t)
    const controller = new AbortController()
    let reply
    tree.set('/root', [file('a\\b', 'later')])
    const waiting = new Promise(resolve => {
      sftp[pending] = (arg, cb) => {
        reply = cb
        resolve()
      }
    })
    const closed = []
    sftp.close = (handle, cb) => { closed.push(handle); cb(null) }
    const result = download({ signal: controller.signal })
    await waiting
    controller.abort()
    await assert.rejects(result, { name: 'AbortError' })
    assert.equal(closed.length, pending === 'readdir' || pending === 'realpath' ? 1 : 0)
    if (pending === 'opendir') {
      const late = Buffer.from('late handle')
      reply(null, late)
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(closed, [late])
    } else {
      reply(new Error('Late metadata failure'))
    }
    assert.equal(fs.existsSync(destination), false)
  })
}

test('unknown-size downloads finish on EOF after multiple short reads', async t => {
  const { sftp, tree, file, destination, download } = await fixture(t)
  const data = Buffer.alloc(90000, 'data')
  const entry = file('unknown', data)
  delete entry.attrs.size
  tree.set('/root', [entry])
  const reads = serveLargeFile(sftp, data)
  assert.equal(await download(), data.length)
  assert.equal(reads.peak, 1)
  assert.equal(reads.close, 1)
  assert.deepEqual(await fs.promises.readFile(path.join(destination, 'unknown')), data)
})

test('reports live bytes without a percentage when any sibling has an unknown size', async t => {
  const { tree, file, download } = await fixture(t)
  const unknown = file('unknown', 'second')
  delete unknown.attrs.size
  tree.set('/root', [file('known', 'one'), unknown])
  const events = []
  assert.equal(await download({ onProgress: (...progress) => events.push(progress) }), 9)
  assert.deepEqual(events, [[3, null], [9, null], [9, 9]])
})

for (const size of ['small', 'unknown']) {
  for (const pending of ['open', 'close']) {
    test(`cancelling a stalled ${pending} releases the staging file (size: ${size})`, async t => {
      const { sftp, tree, file, destination, download } = await fixture(t)
      const entry = file('keep', 'new')
      if (size === 'unknown') delete entry.attrs.size
      tree.set('/root', [entry])
      await fs.promises.mkdir(destination)
      await fs.promises.writeFile(path.join(destination, 'keep'), 'old')
      const fileHandle = Buffer.from('file')
      let reply
      let closeCount = 0
      const directoryClose = sftp.close
      const waiting = new Promise(resolve => {
        sftp.open = (p, flags, cb) => {
          if (pending === 'open') { reply = cb; resolve() } else cb(null, fileHandle)
        }
        sftp.read = (h, buf, off, len, pos, cb) => {
          const bytes = pos ? 0 : buf.write('new', off)
          cb(null, bytes)
        }
        sftp.close = (h, cb) => {
          if (h !== fileHandle) return directoryClose(h, cb)
          ++closeCount
          if (pending === 'close') { reply = cb; resolve() } else cb(null)
        }
      })
      const controller = new AbortController()
      const result = download({ signal: controller.signal })
      await waiting
      controller.abort()
      await assert.rejects(result, { name: 'AbortError' })
      assert.deepEqual(await fs.promises.readdir(destination), ['keep'])
      assert.equal(await fs.promises.readFile(path.join(destination, 'keep'), 'utf8'), 'old')
      reply(null, fileHandle)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(closeCount, 1)
    })
  }
}

for (const pending of ['readdir', 'read']) {
  test(`ssh2 EOF during ${pending} releases the transfer without queuing CLOSE on a dead subsystem`, async t => {
    const { SFTP } = require('@electerm/ssh2/lib/protocol/SFTP')
    const { sftp: fixtureSftp, tree, file, destination } = await fixture(t)
    let sent
    const requested = new Promise(resolve => { sent = resolve })
    const sftp = new SFTP({ _protocol: { channelData: sent } }, {
      type: 'session', incoming: {}, outgoing: { state: 'open', id: 1, window: 65536, packetSize: 32768 }
    })
    tree.set('/root', [file('keep', 'new')])
    await fs.promises.mkdir(destination)
    await fs.promises.writeFile(path.join(destination, 'keep'), 'old')

    // Leave the stalled request, EOF callback draining and any subsequent dead
    // CLOSE entirely to the installed ssh2 implementation.
    sftp.lstat = fixtureSftp.lstat
    sftp.opendir = fixtureSftp.opendir
    sftp.open = fixtureSftp.open
    if (pending === 'read') sftp.readdir = fixtureSftp.readdir
    sftp.close = function (h, cb) {
      if (!this.readable) return SFTP.prototype.close.call(this, h, cb)
      fixtureSftp.close(h, cb)
    }
    const result = downloadSftpFolder(sftp, '/root', destination)
    await requested
    assert.equal(Object.keys(sftp._requests).length, 1)
    if (pending === 'read') assert.equal((await fs.promises.readdir(destination)).length, 2)
    sftp.push(null)
    await assert.rejects(result, /SFTP connection closed/)
    assert.deepEqual(Object.keys(sftp._requests), [])
    assert.deepEqual(await fs.promises.readdir(destination), ['keep'])
    assert.equal(await fs.promises.readFile(path.join(destination, 'keep'), 'utf8'), 'old')
  })
}

test('concurrent paused downloads share channel listeners and release them on disconnect', async t => {
  const { sftp, destination } = await fixture(t)
  const count = 16
  let waiting = 0
  let ready
  const paused = new Promise(resolve => { ready = resolve })
  const results = Array.from({ length: count }, () => downloadSftpFolder(sftp, '/root', destination, {
    waitIfPaused () {
      if (++waiting === count) ready()
      return new Promise(() => {})
    }
  }))
  await paused
  const events = ['error', 'end', 'close']
  assert.deepEqual(events.map(name => sftp.listenerCount(name)), [1, 1, 1])
  const failure = new Error('Connection lost while paused')
  sftp.emit('error', failure)
  for (const result of await Promise.allSettled(results)) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason, failure)
  }
  assert.deepEqual(events.map(name => sftp.listenerCount(name)), [0, 0, 0])
})

test('one owner cancellation preserves other transfers and their channel watcher', async t => {
  const { sftp, destination } = await fixture(t)
  const first = new AbortController()
  const second = new AbortController()
  let pending = 0
  let started
  const paused = new Promise(resolve => { started = resolve })
  const run = signal => downloadSftpFolder(sftp, '/root', destination, {
    signal,
    waitIfPaused: () => {
      if (++pending === 2) started()
      return new Promise(() => {})
    }
  })
  const firstResult = run(first.signal)
  const secondResult = run(second.signal)
  await paused
  const cancel = new Error('First owner cancelled')
  first.abort(cancel)
  await assert.rejects(firstResult, err => err === cancel)
  assert.equal(sftp.listenerCount('end'), 1)
  assert.equal(second.signal.aborted, false)
  const failure = new Error('SFTP failed')
  sftp.emit('error', failure)
  await assert.rejects(secondResult, err => err === failure)
  assert.equal(sftp.listenerCount('end'), 0)
})

for (const status of ['available', 'unsupported', 'denied']) {
  test(`preserves a regular file's permissions when READDIR omits mode and LSTAT is ${status}`, async t => {
    const { sftp, tree, file, destination, download } = await fixture(t)
    const entries = ['script', 'other'].map(name => {
      const entry = file(name, 'bytes')
      delete entry.attrs.mode
      entry.longname = '-rwsr-Sr-t+ 1 owner group 5 Jan 1 ' + name
      return entry
    })
    tree.set('/root', entries)
    const statPaths = []
    const rootStat = sftp.lstat
    sftp.lstat = (p, cb) => {
      if (p === '/root') return rootStat(p, cb)
      statPaths.push(p)
      if (status === 'available') return cb(null, { mode: 0o100751 })
      cb(Object.assign(new Error(status), { code: status === 'unsupported' ? 8 : 3 }))
    }
    const chmod = t.mock.method(fs.promises, 'chmod')
    assert.equal(await download(), 10)
    const expected = status === 'available' ? 0o751 : 0o745
    assert.deepEqual(chmod.mock.calls.map(call => call.arguments[1]), [expected, expected])
    assert.deepEqual(statPaths, status === 'unsupported' ? ['/root/script'] : ['/root/script', '/root/other'])
    assert.equal(await fs.promises.readFile(path.join(destination, 'script'), 'utf8'), 'bytes')
  })
}

function trackSiblingReads (sftp, maxOpen = Infinity) {
  const files = new Set()
  const successful = []
  const refused = []
  let peak = 0
  const open = sftp.open
  const close = sftp.close
  const read = sftp.read
  sftp.open = (p, flags, cb) => {
    if (files.size >= maxOpen) {
      refused.push(p)
      return cb(Object.assign(new Error('Failure'), { code: 4 }))
    }
    open(p, flags, (error, handle) => {
      if (!error) {
        successful.push(p)
        files.add(handle)
        peak = Math.max(peak, files.size)
      }
      cb(error, handle)
    })
  }
  sftp.read = (...args) => setImmediate(() => {
    if (!files.has(args[0])) return args.at(-1)(new Error('Handle closed'))
    read(...args)
  })
  sftp.close = (handle, cb) => {
    files.delete(handle)
    close(handle, cb)
  }
  return { files, successful, refused, get peak () { return peak } }
}

test('small siblings overlap bounded SFTP handles and publish in listing order', async t => {
  const { sftp, file, tree, destination, download } = await fixture(t)
  const entries = Array.from({ length: 20 }, (_, i) => file('entry-' + i, String(i)))
  tree.set('/root', entries)
  const tracking = trackSiblingReads(sftp)
  const renamed = t.mock.method(fs.promises, 'rename')
  assert.equal(await download(), 30)
  assert.equal(tracking.peak, 8)
  assert.equal(tracking.files.size, 0)
  assert.deepEqual(renamed.mock.calls.map(call => path.basename(call.arguments[1])), entries.map(e => e.filename))
  for (let i = 0; i < entries.length; i++) {
    assert.equal(await fs.promises.readFile(path.join(destination, entries[i].filename), 'utf8'), String(i))
  }
})

test('limits small-file read-ahead by total bytes as well as file count', async t => {
  const { sftp, tree, file, download } = await fixture(t)
  const data = Buffer.alloc(700 * 1024)
  tree.set('/root', Array.from({ length: 5 }, (_, i) => file(String(i), data)))
  const tracking = trackSiblingReads(sftp)
  assert.equal(await download(), 5 * data.length)
  assert.equal(tracking.peak, 2)
})

test('a one-handle server retries refused sibling opens serially and reports each byte once', async t => {
  const { sftp, file, tree, download } = await fixture(t)
  const entries = Array.from({ length: 12 }, (_, i) => file('entry-' + i, 'x'))
  tree.set('/root', entries)
  const tracking = trackSiblingReads(sftp, 1)
  const progress = []
  assert.equal(await download({ onProgress: (bytes, total) => progress.push([bytes, total]) }), entries.length)
  assert.equal(tracking.peak, 1)
  assert.ok(tracking.refused.length > 0 && tracking.refused.length < entries.length)
  assert.equal(tracking.files.size, 0)
  assert.deepEqual(tracking.successful, entries.map(e => '/root/' + e.filename))
  assert.deepEqual(progress, entries.map((e, i) => [i + 1, entries.length]))
})

test('an unreadable sibling cancels outstanding reads and preserves existing destination files', async t => {
  const { sftp, file, tree, destination, download } = await fixture(t)
  tree.set('/root', [file('a', 'new'), file('b', Buffer.alloc(50000)), file('c', 'late')])
  await fs.promises.mkdir(destination)
  await fs.promises.writeFile(path.join(destination, 'a'), 'old')
  const tracking = trackSiblingReads(sftp)
  const lateReplies = []
  const read = sftp.read
  sftp.read = (h, buf, off, len, pos, cb) => {
    if (h.toString() === '/root/b' && pos === 0) return setImmediate(() => cb(Object.assign(new Error('Denied'), { code: 3 })))
    if (h.toString() !== '/root/a') { lateReplies.push(cb); return }
    read(h, buf, off, len, pos, cb)
  }
  await assert.rejects(download(), /Denied/)
  assert.ok(tracking.peak > 1)
  assert.equal(tracking.files.size, 0)
  assert.deepEqual(await fs.promises.readdir(destination), ['a'])
  assert.equal(await fs.promises.readFile(path.join(destination, 'a'), 'utf8'), 'old')
  assert.ok(lateReplies.length >= 2)
  for (const reply of lateReplies) reply(new Error('Handle closed'))
})
