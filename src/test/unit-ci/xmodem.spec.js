const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Xmodem } = require('xmodem2')
const { XmodemSession, XmodemManager, XMODEM_STATE } = require('../../app/server/xmodem')

const CRC = 0x43
const ACK = 0x06
const NAK = 0x15
const CAN = 0x18
const EOT = 0x04
const bytes = (...values) => Buffer.from(values)

function setup (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmodem-'))
  const source = path.join(dir, 'input.bin')
  const data = Buffer.from(Array.from({ length: 130 }, (_, index) => index))
  fs.writeFileSync(source, data)
  const written = []
  const messages = []
  const term = {
    writeRaw: data => written.push(data),
    write: () => assert.fail('Must bypass text line ending conversion')
  }
  const ws = { s: msg => messages.push(msg) }
  const session = new XmodemSession(term, ws)
  const events = () => messages.map(m => m.event)
  t.after(() => {
    session.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { session, written, messages, events, term, ws, dir, data, source }
}

test('early CRC request, final block retry and EOT ACK restore terminal I/O exactly once', async t => {
  const { session, written, messages, events, source, data } = setup(t)
  assert.equal(session.handleData(Buffer.from('hello')), false)
  session.startSend()
  assert.equal(session.isActive(), true)
  session.handleData(bytes(CRC))
  const done = session.setSendFiles([{ path: source }])
  assert.equal(session.state, XMODEM_STATE.SENDING)
  assert.deepEqual(written[0].subarray(3, 131), data.subarray(0, 128))
  session.handleData(bytes(ACK))
  session.handleData(bytes(NAK))
  assert.deepEqual(written[1].subarray(3, 6), bytes(128, 129, 26))
  assert.deepEqual(written[2], written[1])
  session.handleData(bytes(ACK))
  assert.deepEqual(written[3], bytes(EOT))
  assert.equal(session.isActive(), true)
  assert.ok(!events().includes('file-complete'))
  assert.ok(!events().includes('session-end'))
  session.handleData(bytes(ACK))
  await done
  assert.equal(session.state, XMODEM_STATE.IDLE)
  assert.equal(session.isActive(), false)
  assert.deepEqual(events().slice(-3), ['progress', 'file-complete', 'session-end'])
  assert.equal(messages.at(-3).transferred, data.length)
  assert.equal(messages.at(-2).path, source)
  assert.ok(messages.every(msg => msg.action === 'xmodem-event'))
  assert.equal(session.handleData(bytes(ACK)), false)
  assert.equal(session.handleData(Buffer.from('hello\n')), false)
  assert.equal(session.handleData(bytes(13)), false)
  assert.equal(written.length, 4)
})

test('a lost EOT ACK retries EOT, then reports timeout without success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { session, written, events, source } = setup(t)
  fs.truncateSync(source)
  session.startSend()
  const done = session.setSendFiles([{ path: source }])
  session.handleData(bytes(NAK))
  for (let i = 0; i < 11; i++) t.mock.timers.tick(10000)
  await done
  assert.equal(written.filter(b => b[0] === EOT).length, 11)
  assert.equal(written.at(-1)[0], CAN)
  assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
  assert.ok(!events().includes('file-complete'))
  assert.equal(session.isActive(), false)
})

test('a stalled final ACK can time out or be cancelled without blocking a new download', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { session, term, events, dir, messages } = setup(t)
  term.writeRaw = data => data[0] === ACK ? new Promise(() => {}) : Promise.resolve()
  for (const cancel of [true, false]) {
    session.startReceive()
    const done = session.setSavePath(dir, 'firmware.bin')
    session.handleData(bytes(EOT))
    await Promise.resolve()
    assert.ok(session.isActive())
    if (cancel) session.cancel()
    else t.mock.timers.tick(10000)
    await done
    assert.equal(session.isActive(), false)
    assert.equal(fs.existsSync(path.join(dir, 'firmware.bin')), false)
  }
  assert.equal(events().filter(event => event === 'session-end').length, 2)
  assert.equal(events().filter(event => event === 'session-error').length, 1)
  assert.match(messages.at(-2).error, /write timed out/)
  assert.ok(!events().includes('file-complete'))
})

test('a prompt following the final ACK in the same read reaches the terminal after session-end', async t => {
  const { session, events, source } = setup(t)
  const output = []
  session.startSend()
  const done = session.setSendFiles([{ path: source }])
  session.handleData(bytes(CRC))
  session.handleData(bytes(ACK))
  session.handleData(bytes(ACK))
  const prompt = Buffer.from('\r\nFlashed\r> ')
  session.handleData(Buffer.concat([bytes(0, ACK), prompt]), data => {
    assert.equal(events().at(-1), 'session-end')
    output.push(data)
  })
  await done
  assert.deepEqual(output, [prompt])
})

for (const response of [ACK, NAK]) {
  test(`an upload response (${response}) and cancellation can share a serial read`, async t => {
    const { session, events, source, written } = setup(t)
    const output = []
    session.startSend()
    const done = session.setSendFiles([{ path: source }])
    session.handleData(bytes(CRC))
    session.handleData(bytes(ACK, ACK))
    assert.equal(written.length, 2, 'a duplicate ACK must not acknowledge the next packet')
    const diagnostic = Buffer.from('Image rejected\r\nboot> ')
    session.handleData(Buffer.concat([bytes(response, CAN, CAN), diagnostic]), data => output.push(data))
    await Promise.resolve()
    assert.equal(session.isActive(), false)
    await done
    assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
    assert.deepEqual(output, [diagnostic])
  })
}

for (const direction of ['upload', 'download']) {
  test(`remote cancellation preserves the device diagnostic and prompt during ${direction}`, async t => {
    const { session, events, source, dir } = setup(t)
    const output = []
    let done
    if (direction === 'upload') {
      session.startSend()
      done = session.setSendFiles([{ path: source }])
      session.handleData(bytes(CRC))
      session.handleData(bytes(ACK))
      session.handleData(bytes(ACK))
    } else {
      session.startReceive()
      done = session.setSavePath(dir, 'output.bin')
    }
    session.handleData(Buffer.from('\x18\x18\r\nImage rejected\r\n'), data => {
      assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
      output.push(data)
    })
    session.handleData(Buffer.from('boot> '))
    await done
    assert.deepEqual(output, [Buffer.from('\r\nImage rejected\r\nboot> ')])
    assert.ok(!events().includes('file-complete'))
  })
}

test('receive requests CRC, preserves binary padding and avoids filename collisions', async t => {
  const { session, written, messages, events, dir, source, data, term } = setup(t)
  const sender = new Xmodem({
    blockSize: 1024,
    write (bytes) {
      session.handleData(bytes.subarray(0, 17))
      session.handleData(bytes.subarray(17))
    }
  })
  term.writeRaw = bytes => {
    written.push(bytes)
    sender.feed(bytes)
  }
  const sent = sender.send(data)
  session.startReceive()
  assert.equal(written.length, 0)
  await Promise.all([sent, session.setSavePath(dir, 'input.bin')])
  assert.deepEqual(written, [bytes(CRC), bytes(ACK), bytes(ACK)])
  assert.deepEqual(events().slice(-2), ['file-complete', 'session-end'])
  const file = messages.at(-2)
  assert.equal(path.dirname(file.path), dir)
  assert.match(file.name, /^input\.bin\./)
  assert.deepEqual(fs.readFileSync(source), data)
  assert.deepEqual(fs.readFileSync(file.path), Buffer.concat([data, Buffer.alloc(1024 - data.length, 26)]))
  assert.equal(session.isActive(), false)
})

test('receive buffers early bytes, sanitizes the filename and accepts an empty file', async t => {
  const { session, messages, dir } = setup(t)
  const output = []
  session.startReceive()
  session.handleData(bytes(EOT, 62, 32), data => output.push(data))
  await session.setSavePath(dir, '../firmware.bin')
  assert.deepEqual(output, [Buffer.from('> ')])
  assert.equal(messages.at(-2).path, path.join(dir, '.._firmware.bin'))
  assert.equal(fs.statSync(messages.at(-2).path).size, 0)
})

test('receive abort removes incomplete output and allows a retry under the same name', async t => {
  const { session, dir, events } = setup(t)
  const file = path.join(dir, 'firmware.bin')
  session.startReceive()
  const failed = session.setSavePath(dir, 'firmware.bin')
  session.handleData(bytes(CAN))
  await failed
  assert.equal(fs.existsSync(file), false)

  const sender = new Xmodem({ write: data => session.handleData(data) })
  const sent = sender.send(Buffer.alloc(128, EOT))
  session.startReceive()
  const interrupted = session.setSavePath(dir, 'firmware.bin')
  sender.feed(bytes(CRC))
  assert.equal(fs.statSync(file).size, 128)
  session.cancel()
  sender.cancel()
  await assert.rejects(sent)
  await interrupted
  assert.equal(fs.existsSync(file), false)
  assert.ok(!events().includes('file-complete'))

  session.startReceive()
  const retry = session.setSavePath(dir, 'firmware.bin')
  session.handleData(bytes(EOT))
  await retry
  assert.equal(fs.statSync(file).size, 0)
})

test('cancel never removes a file that replaced the download', async t => {
  const { session, dir } = setup(t)
  const file = path.join(dir, 'firmware.bin')
  session.startReceive()
  const done = session.setSavePath(dir, 'firmware.bin')
  fs.renameSync(file, file + '.moved')
  fs.writeFileSync(file, 'replacement')
  session.cancel()
  await done
  assert.equal(fs.readFileSync(file, 'utf8'), 'replacement')
})

test('setup failure and selection cancellation release a waiting peer exactly once', async t => {
  const { session, written, source, events } = setup(t)
  session.startSend()
  session.handleData(bytes(CRC))
  await session.setSendFiles([{ path: source + '.missing' }])
  assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
  session.startSend()
  session.handleData(bytes(NAK))
  session.cancel()
  assert.deepEqual(written, [bytes(CAN, CAN), bytes(CAN, CAN)])
})

test('selection and filesystem errors release the terminal without reporting success', async t => {
  const { session, source, events } = setup(t)
  for (const files of [[], [{ path: source + '.missing' }], [{ path: source }, { path: source }]]) {
    session.startSend()
    await session.setSendFiles(files)
    assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
    assert.equal(session.isActive(), false)
  }
  session.startReceive()
  await session.setSavePath(source)
  assert.deepEqual(events().slice(-2), ['session-error', 'session-end'])
  assert.equal(session.isActive(), false)
  assert.ok(!events().includes('file-complete'))
})

test('a local cancel can be followed immediately by another transfer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { session, written, source, events } = setup(t)
  session.startSend()
  const cancelled = session.setSendFiles([{ path: source }])
  session.cancel()
  assert.equal(written.at(-1)[0], CAN)
  session.startSend()
  const next = session.setSendFiles([{ path: source }])
  await cancelled
  assert.equal(session.isActive(), true)
  session.handleData(bytes(CAN))
  await next
  t.mock.timers.tick(120000)
  assert.equal(events().filter(e => e === 'session-end').length, 2)
  assert.equal(events().filter(e => e === 'session-error').length, 1)
  assert.ok(!events().includes('file-complete'))
  assert.equal(session.isActive(), false)
})

test('manager isolates terminals and clears selection and transmission timers on destroy', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { term, ws, written, source, events } = setup(t)
  const manager = new XmodemManager()
  manager.handleMessage(1, { event: 'start-send' }, term, ws)
  manager.handleMessage(2, { event: 'start-receive' }, term, ws)
  manager.handleMessage(1, { event: 'send-files', files: [{ path: source }] }, term, ws)
  assert.equal(manager.handleData(1, bytes(CRC)), true)
  assert.equal(manager.handleData(3, bytes(CRC)), false)
  manager.destroySession(1)
  assert.equal(manager.isActive(1), false)
  assert.equal(manager.isActive(2), true)
  manager.destroySession(2)
  const count = written.length
  t.mock.timers.tick(120000)
  await Promise.resolve()
  assert.equal(written.length, count)
  assert.equal(events().filter(e => e === 'session-end').length, 2)
  assert.ok(!events().includes('session-error'))
})
