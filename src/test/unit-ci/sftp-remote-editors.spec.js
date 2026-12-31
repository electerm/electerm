const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, join } = require('node:path')
const { EventEmitter } = require('node:events')
const { registerHooks } = require('node:module')
const { setTimeout: wait } = require('node:timers/promises')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const hook = registerHooks({
  resolve (name, context, next) {
    return next(name === 'original-fs' ? 'node:fs' : name, context)
  }
})
const main = require('../../app/lib/remote-editor-files')
const watcher = require('../../app/lib/watch-file')
hook.deregister()
const editors = import('../../client/components/sftp/remote-editors.js')
const ipc = new EventEmitter()
const file = { path: '/etc', name: 'config.txt', mode: 0o640 }

async function until (done) {
  for (let i = 0; i < 100; i++) {
    if (done()) return
    await wait(50)
  }
  assert.fail('Timed out waiting for the editor change')
}

async function fixture (t, launch) {
  const documents = createDesktopDocuments({ connected: true, send () {} })
  const owner = new EventEmitter()
  owner.send = (event, ...args) => ipc.emit(event, null, ...args)
  const id = documents.current(owner)
  documents.authorize(id)
  const opened = []
  const saved = []
  const errors = []
  global.window = {
    store: { onError: err => errors.push(err) },
    fs: {
      readFile: path => fs.promises.readFile(path, 'utf8'),
      access: path => fs.promises.access(path)
    },
    pre: {
      ipcOnEvent: (event, listener) => ipc.on(event, listener),
      async runGlobalAsync (action, ...args) {
        if (action === 'openFileWithEditor') {
          opened.push(args)
          return launch?.(...args)
        }
        if (action === 'remoteEditorSaved') saved.push(args[0])
        return main[action](documents, id, ...args)
      }
    }
  }
  t.after(() => {
    documents.close()
    for (const [path] of opened) fs.rmSync(path, { force: true })
    delete global.window
  })
  const { createRemoteEditors } = await editors
  const writes = []
  const remote = new Map()
  const sftp = {
    readFile: async path => remote.get(path) ?? 'from ' + path,
    writeFile: async (path, text, mode) => {
      writes.push([path, text, mode])
      remote.set(path, text)
    }
  }
  return { opened, writes, errors, saved, remote, sftp, owner, session: createRemoteEditors(sftp) }
}

test('auto-open requires a desktop editor command and explicit opt-in', async t => {
  const { getAutoOpenCustomEditorCommand: command } = await import('../../client/components/text-editor/custom-editor.js')
  const settings = { customEditorCommand: '  code --wait ' }
  global.window = { et: {}, localStorage: { getItem: key => settings[key] } }
  t.after(() => { delete global.window })
  assert.equal(command(), '')
  settings.customEditorAutoOpen = 'true'
  assert.equal(command(), 'code --wait')
  window.et.isWebApp = true
  assert.equal(command(), '')
  window.et.isWebApp = false
  settings.customEditorCommand = ' '
  assert.equal(command(), '')
})

test('editor changes go to the watching window and stop on navigation or close', async t => {
  const callbacks = new Map()
  t.mock.method(fs, 'watchFile', (path, callback) => callbacks.set(path, callback))
  t.mock.method(fs, 'unwatchFile', path => callbacks.delete(path))
  t.after(() => watcher.cleanWatchFile())
  const events = []
  const editor = name => Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: event => events.push([name, event])
  })
  const first = editor('first')
  const second = editor('second')
  watcher.watchFile('missing-a', first)
  watcher.watchFile('missing-b', second)
  callbacks.get('missing-a')()
  callbacks.get('missing-b')()
  second.emit('destroyed')
  await until(() => events.length > 0)
  assert.deepEqual(events, [['first', 'file-deleted']])
  first.emit('did-navigate')
  assert.equal(callbacks.size, 0)
})

test('failed manual Windows launches release only their own unchanged copies', { skip: process.platform !== 'win32' }, async t => {
  const { openWatchedEditor } = await import('../../client/components/text-editor/custom-editor.js')
  const { openFileWithEditor } = require('../../app/lib/open-file-with-editor')
  const root = fs.mkdtempSync(join(tmpdir(), 'manual-editor-'))
  const local = join(root, 'local.txt')
  const temp = join(root, 'copy.json')
  t.after(() => {
    watcher.cleanWatchFile()
    fs.rmSync(root, { recursive: true, force: true })
    delete global.window
  })
  const owner = new EventEmitter()
  const actions = {
    watchFile: path => watcher.watchFile(path, owner),
    unwatchFile: path => watcher.unwatchFile(path, owner),
    openFileWithEditor
  }
  global.window = {
    pre: { isWin: true, runGlobalAsync: async (action, ...args) => actions[action](...args) },
    fs: { readFile: path => fs.promises.readFile(path, 'utf8'), unlink: fs.promises.unlink }
  }
  fs.writeFileSync(temp, '[]')
  fs.writeFileSync(local, 'original')
  await assert.rejects(openWatchedEditor(temp, 'code.cmd', '[]'), /full path.*\.exe/)
  assert.equal(fs.existsSync(temp), false)
  assert.equal(owner.listenerCount('destroyed'), 0)
  await assert.rejects(openWatchedEditor(local, 'custom.bat'), /full path.*\.exe/)
  assert.equal(fs.readFileSync(local, 'utf8'), 'original')
  assert.equal(owner.listenerCount('destroyed'), 0)

  fs.writeFileSync(temp, 'original')
  actions.openFileWithEditor = () => {
    fs.writeFileSync(temp, 'saved')
    actions.watchFile(local)
    throw new Error('Editor exited with code 1')
  }
  await assert.rejects(openWatchedEditor(temp, 'editor.exe', 'original'), /exited/)
  assert.equal(fs.readFileSync(temp, 'utf8'), 'saved')
  assert.equal(owner.listenerCount('destroyed'), 1)
  actions.unwatchFile(local)
  assert.equal(owner.listenerCount('destroyed'), 0)
})

test('a save between the initial revision and the first poll reaches the server', async t => {
  const { session, writes, saved, errors } = await fixture(t)
  const { statSync } = fs
  // Force the edit into the startup gap without relying on worker scheduling.
  t.mock.method(fs, 'statSync', path => {
    const initial = statSync(path)
    assert.match(basename(path), /^electerm-temp-.*-config\.txt$/)
    fs.writeFileSync(path, 'immediate save')
    return initial
  }, { times: 1 })
  await session.open(file, 'code')
  await until(() => saved.length)
  assert.deepEqual(writes, [['/etc/config.txt', 'immediate save', file.mode]])
  session.close()
  assert.deepEqual(errors, [])
})

test('a pending tab move blocks new editors but keeps existing watchers alive on cancellation', async t => {
  const { session, opened, writes, saved, errors } = await fixture(t)
  assert.equal(session.hasEdits(), false)
  const launching = session.open(file, 'code')
  assert.equal(session.hasEdits(), true)
  await launching
  session.setMoving(true)
  const other = { ...file, path: '/srv' }
  await session.open(other, 'code')
  assert.equal(opened.length, 1)
  assert.match(errors[0].message, /finish moving/)
  session.setMoving(false)
  fs.writeFileSync(opened[0][0], 'saved after cancellation')
  await until(() => saved.length)
  assert.deepEqual(writes, [['/etc/config.txt', 'saved after cancellation', file.mode]])
  await session.open(other, 'code')
  assert.equal(opened.length, 2)
  session.close()
  assert.equal(session.hasEdits(), false)
})

test('opening and saving a UNC-like basename keep the remote directory', async t => {
  const { session, opened, writes, saved, errors } = await fixture(t)
  const name = '\\\\notes.txt'
  await session.open({ ...file, type: 'remote', name }, 'code')
  const [[local]] = opened
  assert.equal(fs.readFileSync(local, 'utf8'), 'from /etc/' + name)
  fs.writeFileSync(local, 'edited')
  await until(() => saved.length)
  assert.deepEqual(writes, [['/etc/' + name, 'edited', file.mode]])
  session.close()
  assert.deepEqual(errors, [])
})

test('background edits isolate paths, reuse an open copy and follow atomic saves', async t => {
  const { opened, writes, errors, saved, session } = await fixture(t)
  await Promise.all([session.open(file, 'code'), session.open(file, 'code')])
  assert.equal(opened.length, 1)
  const [[a, command]] = opened
  assert.equal(command, 'code')
  assert.equal(fs.readFileSync(a, 'utf8'), 'from /etc/config.txt')
  await session.open({ ...file, path: '/srv' }, 'code')
  const [b] = opened[1]
  assert.notEqual(a, b)
  fs.writeFileSync(a, 'first')
  fs.writeFileSync(b, 'second')
  await until(() => saved.length === 2)
  assert.deepEqual(writes.sort(), [
    ['/etc/config.txt', 'first', file.mode],
    ['/srv/config.txt', 'second', file.mode]
  ])
  await session.open({ ...file, id: 'new row' }, 'code')
  assert.equal(opened[2][0], a)
  fs.writeFileSync(a + '.new', '')
  fs.renameSync(a + '.new', a)
  await until(() => saved.length === 3)
  assert.deepEqual(writes[2], ['/etc/config.txt', '', file.mode])
  session.close()
  assert.equal(fs.existsSync(a), false)
  assert.equal(fs.existsSync(b), false)
  assert.deepEqual(errors, [])
})

test('reopening refreshes stale or missing copies and preserves local changes', async t => {
  const { session, opened, remote, saved } = await fixture(t)
  await session.open(file, 'code')
  const [[original]] = opened
  remote.set('/etc/config.txt', 'saved in another editor')
  await session.open(file, 'code')
  const [fresh] = opened[1]
  assert.equal(fs.readFileSync(fresh, 'utf8'), 'saved in another editor')
  assert.equal(fs.existsSync(original), false)
  fs.unlinkSync(fresh)
  await session.open(file, 'code')
  const [restored] = opened[2]
  fs.writeFileSync(restored, 'pending save')
  await session.open(file, 'code')
  assert.equal(opened[3][0], restored)
  assert.equal(fs.readFileSync(restored, 'utf8'), 'pending save')
  await until(() => saved.length)
  assert.equal(remote.get('/etc/config.txt'), 'pending save')
  session.close()
  assert.equal(fs.existsSync(restored), false)
})

test('undo after a partial upload repairs the server before acknowledging the save', async t => {
  const { session, opened, sftp, remote, errors, saved } = await fixture(t)
  await session.open(file, 'code')
  const [[path]] = opened
  const write = sftp.writeFile
  sftp.writeFile = async path => {
    remote.set(path, '')
    throw new Error('interrupted after truncation')
  }
  const original = fs.readFileSync(path, 'utf8')
  fs.writeFileSync(path, 'interrupted')
  await until(() => errors.length)
  await session.open(file, 'code')
  assert.equal(opened[1][0], path)
  assert.equal(fs.readFileSync(path, 'utf8'), 'interrupted')
  sftp.writeFile = write
  fs.writeFileSync(path, original)
  await until(() => saved.length)
  assert.equal(remote.get('/etc/config.txt'), original)
  session.close()
})

test('long remote names fit a local filename and retain the editor extension', async t => {
  const { session, opened } = await fixture(t)
  for (const stem of ['a'.repeat(210), '文'.repeat(82)]) {
    await session.open({ ...file, name: stem + '.txt' }, 'code')
    const [path] = opened.at(-1)
    assert.ok(path.endsWith('.txt'))
    assert.ok(Buffer.byteLength(basename(path)) <= 255)
  }
  session.close()
})

test('the watcher runs during launch and uploads cannot overtake one another', async t => {
  const gate = Promise.withResolvers()
  const { session, opened, sftp, saved, remote } = await fixture(t, () => gate.promise)
  const first = Promise.withResolvers()
  const writes = []
  sftp.writeFile = async (path, text) => {
    writes.push(text)
    if (text === 'first') await first.promise
    remote.set(path, text)
  }
  const opening = session.open(file, 'code --wait')
  await until(() => opened.length)
  const [[path]] = opened
  fs.writeFileSync(path, 'first')
  await until(() => writes.length)
  let next = false
  ipc.once('remote-editor-change', () => { next = true })
  fs.writeFileSync(path, 'next')
  await until(() => next)
  assert.deepEqual(writes, ['first'])
  first.resolve()
  gate.resolve()
  await opening
  await until(() => saved.length === 2)
  assert.deepEqual(writes, ['first', 'next'])
  session.close()
})

test('failed uploads report the local copy and a later save can still succeed', async t => {
  const { session, opened, sftp, saved, errors, writes } = await fixture(t)
  const write = sftp.writeFile
  sftp.writeFile = async () => { throw new Error('upload failed') }
  await session.open(file, 'code')
  const [[path]] = opened
  fs.writeFileSync(path, 'pending')
  await until(() => errors.length)
  assert.ok(errors[0].message.includes(path))
  assert.equal(saved.length, 0)
  sftp.writeFile = write
  fs.writeFileSync(path, 'recovered')
  await until(() => saved.length)
  assert.deepEqual(writes, [['/etc/config.txt', 'recovered', file.mode]])
  session.close()
  assert.equal(fs.existsSync(path), false)
})

test('launch errors and document teardown remove only managed copies', async t => {
  const { session, opened, owner } = await fixture(t, (_, command) => {
    if (command === 'missing') throw new Error('cannot launch')
  })
  await assert.rejects(session.open(file, 'missing'), /cannot launch/)
  assert.equal(fs.existsSync(opened[0][0]), false)
  await session.open(file, 'code')
  owner.emit('did-navigate')
  assert.equal(fs.existsSync(opened[1][0]), false)
})

test('a failed initial write removes its partial temporary copy', async t => {
  const { session, sftp, opened } = await fixture(t)
  const name = `partial-${process.pid}.txt`
  // Node's writeFile accepts an async iterable, so fail after the first chunk.
  sftp.readFile = async function * () {
    yield 'partial text'
    throw new Error('disk full')
  }
  await assert.rejects(session.open({ ...file, name }, 'code'), /disk full/)
  assert.equal(opened.length, 0)
  assert.deepEqual(fs.readdirSync(tmpdir()).filter(f => f.endsWith('-' + name)), [])
})

test('closing before the next poll retains a save that has not reached the server', async t => {
  const { session, opened, errors } = await fixture(t)
  await session.open(file, 'code')
  const [[path]] = opened
  fs.writeFileSync(path, 'not uploaded')
  session.close()
  await until(() => errors.length)
  assert.ok(errors[0].message.includes(path))
  assert.equal(fs.readFileSync(path, 'utf8'), 'not uploaded')
})
