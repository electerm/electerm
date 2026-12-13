const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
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
    fs: { readFile: path => fs.promises.readFile(path, 'utf8') },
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
  const sftp = {
    readFile: async path => 'from ' + path,
    writeFile: async (...args) => writes.push(args)
  }
  return { opened, writes, errors, saved, sftp, owner, session: createRemoteEditors(sftp) }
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

test('the watcher runs during launch and uploads cannot overtake one another', async t => {
  const gate = Promise.withResolvers()
  const { session, opened, sftp, saved } = await fixture(t, () => gate.promise)
  const first = Promise.withResolvers()
  const writes = []
  sftp.writeFile = async (_, text) => {
    writes.push(text)
    if (text === 'first') await first.promise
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
