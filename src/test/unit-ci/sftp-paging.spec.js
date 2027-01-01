const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Sftp } = require('../../app/server/session-sftp')

const eof = Object.assign(new Error('EOF'), { code: 1 })
const batch = Array.from({ length: 100 }, (_, i) => ({
  filename: String(i), attrs: { mode: 0o40755, mtime: i }
}))

function fixture (...responses) {
  const session = new Sftp({}, null, true)
  const closed = []
  session.sftp = {
    maxOpenHandles: Infinity,
    opendir (path, cb) { cb(null, Buffer.from(path)) },
    readdir (handle, cb) {
      const response = responses.shift()
      if (typeof response === 'function') return response(cb)
      if (response instanceof Error) return cb(response)
      cb(null, response)
    },
    close (handle, cb) {
      closed.push(handle.toString())
      cb()
    }
  }
  return { session, closed }
}

test('paging requires room to open a replacement directory before closing the visible one', async () => {
  const { session } = fixture()
  session.client = { config: { username: 'test' } }
  session.remoteInitSftp = async () => 'ok'
  const connect = () => session.connect({}, { returnAccount: true })
  session.sftp.maxOpenHandles = undefined
  assert.equal((await connect()).listPage, true)
  session.sftp.maxOpenHandles = 1
  assert.equal((await connect()).listPage, false)
  session.sftp.maxOpenHandles = 2
  assert.equal((await connect()).listPage, true)
  session.isSshFsFallback = true
  assert.equal((await connect()).listPage, false)
})

test('OpenSSH listings send both initial reads before either reply and preserve request order', async () => {
  const replies = []
  const hold = cb => replies.push(cb)
  const { session, closed } = fixture(hold, hold, [{ filename: 'last' }], eof)
  session.sftp._isOpenSSH = true
  const pending = session.listPage('/large')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(replies.length, 2)
  const second = batch.map(entry => ({ filename: 'next-' + entry.filename }))
  replies[1](null, second)
  replies[0](null, batch)
  const first = await pending
  assert.deepEqual(first.items.map(item => item.name), batch.concat(second).map(entry => entry.filename))
  assert.ok(first.cursor)
  await session.acceptDirectory(first.cursor)
  const last = await session.listPage('/large', first.cursor)
  assert.deepEqual(last.items.map(item => item.name), ['last'])
  assert.equal(last.cursor, null)
  assert.deepEqual(closed, ['/large'])
})

test('an early OpenSSH EOF waits for the first reply, including filtered dot entries', async () => {
  for (const entries of [[], batch.slice(0, 3)]) {
    let release
    const { session, closed } = fixture(cb => { release = cb }, eof)
    session.sftp._isOpenSSH = true
    session.sftp.maxOpenHandles = undefined
    const pending = session.listPage('/small')
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(closed, [])
    release(null, entries)
    const page = await pending
    assert.equal(page.items.length, entries.length)
    assert.equal(page.cursor, null)
    assert.deepEqual(closed, ['/small'])
    assert.equal(session.handlesInUse, 0)
  }
})

test('a failed pipelined read closes the directory once and discards the late reply', { timeout: 3000 }, async () => {
  let release
  const { session, closed } = fixture(cb => { release = cb }, new Error('read failed'))
  session.sftp._isOpenSSH = true
  await assert.rejects(session.listPage('/failed'), /read failed/)
  release(null, batch)
  assert.deepEqual(closed, ['/failed'])
  assert.equal(session.handlesInUse, 0)
})

test('other servers and bulk reads keep one READDIR in flight', async () => {
  for (const [openSSH, bulk] of [[false, false], [true, true]]) {
    let release
    let secondRead = false
    const { session } = fixture(cb => { release = cb }, cb => {
      secondRead = true
      cb(eof)
    })
    session.sftp._isOpenSSH = openSSH
    const pending = session.listPage('/small', null, bulk)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(secondRead, false)
    release(null, batch)
    const page = await pending
    assert.equal(secondRead, true)
    assert.equal(page.items.length, 100)
    assert.equal(page.cursor, null)
  }
})

test('empty READDIR batches do not end a listing and EOF closes the handle', async () => {
  const { session, closed } = fixture([], batch, batch, [], batch.slice(0, 1), eof)
  const { items, cursor } = await session.listPage('/a')
  await session.acceptDirectory(cursor)
  assert.equal(items.length, 200)
  assert.equal(items[1].type, 'd')
  assert.equal(items[1].modifyTime, 1000)
  assert.ok(cursor)
  assert.deepEqual(closed, [])
  await assert.rejects(session.listPage('/b', cursor), /expired/)
  const last = await session.listPage('/a', cursor)
  assert.equal(last.items.length, 1)
  assert.equal(last.cursor, null)
  assert.deepEqual(closed, ['/a'])
  await assert.rejects(session.listPage('/a', cursor), /expired/)
})

test('small packets bound first-page latency and bulk reads continue from the same handle', async () => {
  const packets = Array.from({ length: 12 }, (_, i) => [batch[i]])
  const { session, closed } = fixture(...packets, eof)
  const first = await session.listPage('/small')
  await session.acceptDirectory(first.cursor)
  assert.equal(first.items.length, 4)
  const rest = await session.listPage('/small', first.cursor, true)
  assert.equal(rest.cursor, null)
  assert.deepEqual(first.items.concat(rest.items).map(file => file.name), packets.map(([entry]) => entry.filename))
  assert.deepEqual(closed, ['/small'])
})

test('an unadvertised single-handle limit leaves room for files and navigation', async () => {
  const { session, closed } = fixture(batch, batch, eof, batch, batch, eof)
  session.sftp.maxOpenHandles = undefined
  const handles = new Set()
  session.sftp.opendir = (path, cb) => {
    if (handles.size) return cb(Object.assign(new Error('Failure'), { code: 4 }))
    if (path === '/missing') return cb(Object.assign(new Error('Missing'), { code: 2 }))
    handles.add(path)
    cb(null, path)
  }
  session.sftp.open = (path, flags, cb) => session.sftp.opendir(path, cb)
  session.sftp.close = (handle, cb) => {
    handles.delete(handle)
    closed.push(handle)
    cb()
  }
  const first = await session.listPage('/large')
  assert.equal(first.items.length, 200)
  await session.acceptDirectory(first.cursor)
  await session.touch('/large/new')
  assert.equal(first.cursor, null)
  await assert.rejects(session.listPage('/missing'), /Missing/)
  assert.equal((await session.listPage('/other')).cursor, null)
  assert.deepEqual(closed, ['/large', '/large/new', '/other'])
})

test('parallel recursive deletions share the handle left by a paged directory', async () => {
  for (const limit of [2, undefined]) {
    const { session } = fixture(batch, batch)
    const { sftp } = session
    sftp.maxOpenHandles = limit
    const first = await session.listPage('/large')
    await session.acceptDirectory(first.cursor)
    const removed = []
    let busy = false
    // The paged directory and recursive listing occupy both slots.
    sftp.lstat = (path, cb) => cb(null, { mode: 0o40755 })
    sftp.opendir = (path, cb) => cb(Object.assign(new Error('Too many open handles'), { code: 4 }))
    sftp.readdir = (path, cb) => {
      if (busy) return cb(Object.assign(new Error('Too many open handles'), { code: 4 }))
      busy = true
      setImmediate(() => {
        busy = false
        cb(null, [])
      })
    }
    sftp.rmdir = (path, cb) => {
      removed.push(path)
      cb()
    }
    await Promise.all(['/large/a', '/large/b'].map(path => session.removeDirectoryRecursively(path)))
    assert.deepEqual(removed.sort(), ['/large/a', '/large/b'])
    assert.equal(session.directory.cursor, first.cursor)
    session.kill()
  }
})

test('file opens and replacement directory handles share a two-handle limit in either order', async () => {
  const { session } = fixture(batch, batch, batch, batch)
  const { sftp } = session
  sftp.maxOpenHandles = 2
  const opened = new Set()
  sftp.opendir = (path, cb) => {
    if (opened.size >= 2) return cb(new Error('Too many handles'))
    opened.add(path)
    cb(null, path)
  }
  let finish
  sftp.open = (path, flags, cb) => sftp.opendir(path, (error, handle) => {
    if (error) return cb(error)
    if (path === '/held') finish = () => cb(null, handle)
    else cb(null, handle)
  })
  sftp.close = (handle, cb) => {
    opened.delete(handle)
    cb()
  }
  const first = await session.listPage('/large')
  await session.acceptDirectory(first.cursor)
  const writing = session.touch('/held')
  await new Promise(resolve => setImmediate(resolve))
  const reading = session.listPage('/next')
  finish()
  const [next] = await Promise.all([reading, writing])
  assert.equal(opened.size, 2)
  const queued = session.touch('/new')
  await session.acceptDirectory(next.cursor)
  await queued
  assert.deepEqual([...opened], ['/next'])
  session.kill()
  assert.equal(opened.size, 0)
})

test('a paused shared transfer does not block spare unadvertised handles', { timeout: 3000 }, async () => {
  const { session } = fixture(batch, eof, batch, batch, batch, eof)
  const { sftp } = session
  sftp.maxOpenHandles = undefined
  sftp.open = (path, mode, cb) => sftp.opendir(path, cb)
  const channel = session.transferChannel()
  const open = require('node:util').promisify(channel.open)
  await session.listPage('/small')
  const paused = await open('/paused', 'r')
  // A renamed directory no longer works as a capacity check. This can
  // happen both before and after the first partial page is accepted.
  const missing = new Set(['/small'])
  const opendir = sftp.opendir
  sftp.opendir = (path, cb) => missing.has(path)
    ? cb(Object.assign(new Error('No such file'), { code: 2 }))
    : opendir(path, cb)
  try {
    const large = await session.listPage('/large')
    assert.ok(large.cursor)
    await session.acceptDirectory(large.cursor)
    missing.add('/large')
    const next = await session.listPage('/next')
    assert.equal(next.items.length, 100)
    await session.acceptDirectory(next.cursor)
  } finally {
    channel.close(paused, () => {})
  }
  assert.equal(session.handlesInUse, 0)
})

test('a paused transfer can borrow the visible directory slot and resume after failed navigation', { timeout: 3000 }, async () => {
  const { session, closed } = fixture(batch, batch, batch, eof)
  const { sftp } = session
  sftp.maxOpenHandles = 2
  const open = sftp.opendir
  sftp.opendir = (path, cb) => path === '/missing' ? cb(new Error('Missing')) : open(path, cb)
  sftp.open = (path, mode, cb) => open(path, cb)
  const first = await session.listPage('/large')
  await session.acceptDirectory(first.cursor)
  const channel = session.transferChannel()
  const paused = await require('node:util').promisify(channel.open)('/paused', 'r')
  try {
    await assert.rejects(session.listPage('/missing'), /Missing/)
    assert.equal((await session.listPage('/large', first.cursor)).restart, true)
    const next = await session.listPage('/next')
    assert.equal(next.items.length, 100)
    await session.acceptDirectory(next.cursor)
  } finally {
    channel.close(paused, () => {})
  }
  assert.deepEqual(closed, ['/large', '/next', '/paused'])
  assert.equal(session.handlesInUse, 0)
})

test('a path-specific OPENDIR failure keeps the visible cursor usable', async () => {
  const { session, closed } = fixture(batch, batch, batch, eof)
  session.sftp.maxOpenHandles = undefined
  const { opendir } = session.sftp
  session.sftp.opendir = (path, cb) => path === '/bad'
    ? cb(Object.assign(new Error('Failure'), { code: 4 }))
    : opendir(path, cb)
  const first = await session.listPage('/a')
  await session.acceptDirectory(first.cursor)
  await assert.rejects(session.listPage('/bad'), /Failure/)
  const last = await session.listPage('/a', first.cursor)
  assert.equal(last.items.length, 100)
  assert.equal(last.cursor, null)
  assert.deepEqual(closed, ['/a', '/a'])
})

test('failed navigation preserves the previous cursor and a read error releases it', async () => {
  const { session, closed } = fixture(batch, batch, new Error('denied'), new Error('read failed'))
  const { cursor } = await session.listPage('/a')
  await session.acceptDirectory(cursor)
  await assert.rejects(session.listPage('/b'), /denied/)
  assert.deepEqual(closed, ['/b'])
  await assert.rejects(session.listPage('/a', cursor), /read failed/)
  assert.deepEqual(closed, ['/b', '/a'])
})

test('discarding a paired page releases its slot without retiring the visible cursor', async () => {
  const { session, closed } = fixture(batch, batch, batch, batch, batch, eof)
  session.sftp.maxOpenHandles = 2
  const visible = await session.listPage('/visible')
  await session.acceptDirectory(visible.cursor)
  const pending = await session.listPage('/pending')
  const queued = session.withFileHandle(() => 'opened')
  assert.equal(session.handleQueue.length, 1)
  assert.equal(await session.discardDirectory(visible.cursor), false)
  assert.equal(await session.discardDirectory(pending.cursor), true)
  assert.equal(await queued, 'opened')
  assert.deepEqual(closed, ['/pending'])
  const next = await session.listPage('/visible', visible.cursor)
  assert.equal(next.items.length, 100)
  assert.equal(next.cursor, null)
})

test('a discarded first page followed by failed navigation leaves the visible cursor readable', async () => {
  const { session, closed } = fixture(batch, batch, batch, batch, new Error('denied'), batch, eof)
  const visible = await session.listPage('/visible')
  await session.acceptDirectory(visible.cursor)
  await session.listPage('/discarded')
  await assert.rejects(session.listPage('/denied'), /denied/)
  const next = await session.listPage('/visible', visible.cursor)
  assert.equal(next.items.length, 100)
  assert.equal(next.cursor, null)
  assert.deepEqual(closed, ['/discarded', '/denied', '/visible'])
})

test('late reads cannot replace a newer directory or double-close a handle', async () => {
  let release
  const { session, closed } = fixture(batch, batch, cb => { release = cb }, batch, batch)
  const { cursor } = await session.listPage('/old')
  await session.acceptDirectory(cursor)
  const pending = session.listPage('/old', cursor)
  await assert.rejects(session.listPage('/old', cursor), /expired/)
  const next = await session.listPage('/new')
  await session.acceptDirectory(next.cursor)
  release(null, batch)
  await assert.rejects(pending, /cancelled/)
  session.kill()
  assert.deepEqual(closed, ['/old', '/new'])
})

test('an OPENDIR that completes after a switch is released without reading', async () => {
  const { session, closed } = fixture(eof)
  const open = session.sftp.opendir
  let release
  session.sftp.opendir = (path, cb) => { release = cb }
  const pending = session.listPage('/slow')
  session.sftp.opendir = open
  await session.listPage('/empty')
  release(null, Buffer.from('/slow'))
  await assert.rejects(pending, /cancelled/)
  assert.deepEqual(closed, ['/empty', '/slow'])
})
