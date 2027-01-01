// session-serial -> log -> runtime-constants requires ../package.json unless
// isDev, and that file only exists in a packaged app. See rdp-errors.spec.js.
process.env.NODE_ENV = 'development'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { TerminalSerial } = require('../../app/server/session-serial')
const { SerialView } = require('../../app/server/serial-view')

// no init(): no serial port is opened, the port is a stub with the two calls
// serialEvent makes (set / get) plus write for the raw send
function setup () {
  const sets = []
  const writes = []
  const port = {
    set (opts, cb) {
      sets.push({ ...opts })
      cb && cb()
    },
    get (cb) {
      cb(null, { cts: true, dsr: false, dcd: true })
    },
    write (data) {
      writes.push(data)
    }
  }
  const term = new TerminalSerial({ path: '/dev/null', uid: 'test' }, null, true)
  term.port = port
  term.view = new SerialView({ rows: 24 })
  term.signals = { dtr: true, rts: true, brk: false }
  term.framer = null
  term.rxConverter = null
  term.rxLineEnding = 'none'
  term.txLineEnding = '\r'
  const ui = []
  const data = []
  term._wsUiHandler = buf => ui.push(buf)
  term._wsDataHandler = buf => data.push(buf)
  const sent = []
  const ws = {
    readyState: 1,
    s: msg => sent.push(msg)
  }
  return { term, ws, sets, writes, ui, data, sent }
}

const isAsciiRedraw = buf => Buffer.isBuffer(buf) &&
  buf.toString('latin1').startsWith('\x1b[H\x1b[2J')

test('the first serial line update uses the bookmark defaults independently', async t => {
  const { SerialPort } = require('serialport')
  const sets = []
  t.mock.method(SerialPort.prototype, 'open', function (cb) { cb() })
  t.mock.method(SerialPort.prototype, 'set', function (signals, cb) {
    sets.push({ ...signals })
    cb()
  })
  for (const [options, dtr, rts] of [
    [{}, true, true],
    [{ initialRts: false }, true, false],
    [{ initialDtr: false }, false, true],
    [{ initialDtr: true, initialRts: true }, true, true],
    [{ initialDtr: true, initialRts: false }, true, false],
    [{ initialDtr: false, initialRts: true }, false, true],
    [{ initialDtr: false, initialRts: false }, false, false]
  ]) {
    const term = new TerminalSerial({ path: 'mock', ...options })
    t.after(() => term.kill())
    await term.init()
    assert.deepEqual(sets.splice(0), [{ dtr, rts, brk: false }])
  }
})

describe('serial event', () => {
  test('encoding changes mark the receive stream before the next port read', async () => {
    const { term, ws, sent } = setup()
    const change = term.serialEvent({ cmd: 'encoding', encode: 'gbk' }, ws)
    assert.deepEqual(sent, [{ action: 'serial-encoding', encode: 'gbk' }])
    await change
  })

  test('toolbar text uses the selected encoding while raw bytes stay intact', async () => {
    const { term, ws, writes, sets, sent } = setup()
    term.txLineEnding = '\r\n'
    await term.serialEvent({ cmd: 'encoding', encode: 'gbk' }, ws)
    assert.deepEqual(sets, [])
    await term.serialEvent({ cmd: 'encoding', encode: 'invalid-encoding' }, ws)
    assert.match(sent.at(-1).error, /Unsupported serial encoding/)
    await term.serialEvent({ cmd: 'send', text: '中文' }, ws)
    assert.deepEqual([...writes[0]], [0xd6, 0xd0, 0xce, 0xc4])
    const bytes = [0, 13, 0xfe, 0xff]
    await term.serialEvent({ cmd: 'send', data: bytes }, ws)
    term.writeRaw(Buffer.from(bytes))
    term.write(Buffer.from([0x80, 0xff]))
    assert.deepEqual(writes.slice(1), [Buffer.from(bytes), Buffer.from(bytes), Buffer.from([0x80, 0xff])])
  })

  test('serial options support both terminal decoding and server encoding', async () => {
    const { serialEncodes, serialEncoding } = await import('../../client/components/bookmark-form/common/encodes.ts')
    const iconv = require('iconv-lite')
    for (const label of serialEncodes) {
      assert.ok(iconv.encodingExists(label), label)
      assert.equal(new TextDecoder(label).decode(iconv.encode('A\r\n', label)), 'A\r\n')
    }
    assert.equal(serialEncoding('GBK'), 'gbk')
    assert.equal(serialEncoding('GB2312'), 'gb2312')
    assert.equal(serialEncoding('x-gbk'), 'gbk')
    assert.equal(serialEncoding('shift_jis'), 'shift-jis')
    assert.equal(serialEncoding('big5-hkscs'), 'big5')
    assert.equal(serialEncoding('gb18030'), 'gb18030')
    assert.equal(serialEncoding(), 'utf-8')
    assert.equal(serialEncoding('unsupported'), 'utf-8')
    assert.equal(serialEncoding('unsupported', null), null)
    assert.equal(serialEncoding('utf-16le', null), null)
    assert.equal(serialEncoding(' shift_jis ', null), 'shift-jis')
    assert.equal(serialEncoding(12, 'gbk'), 'gbk')
  })

  test('serial logs decode split text and reset the decoder on a live encoding change', async t => {
    const { term, ws } = setup()
    const lines = []
    term.sessionLogger = { write: line => lines.push(line) }
    term._initVtParser()
    t.after(() => term._vtTerm.dispose())
    await term.serialEvent({ cmd: 'encoding', encode: 'gbk' }, ws)
    term.writeLog(Buffer.from([0xd6]))
    term.writeLog(Buffer.from([0xd0, 0xce, 0xc4, 13, 10, 0xd6]))
    await term.serialEvent({ cmd: 'encoding', encode: 'utf-8' }, ws)
    term.writeLog(Buffer.from('你好\r\n'))
    await new Promise(resolve => term._vtTerm.write('', resolve))
    assert.deepEqual(lines, ['中文\n', '你好\n'])
  })

  test('set dtr / rts: the port gets all three, the reply has the status lines', async () => {
    const { term, ws, sets, sent } = setup()
    await term.serialEvent({ cmd: 'set', dtr: false }, ws)
    assert.deepEqual(sets.at(-1), { dtr: false, rts: true, brk: false })
    assert.equal(sent.length, 1)
    const reply = sent[0]
    assert.equal(reply.action, 'serial-event')
    assert.equal(reply.dtr, false)
    assert.equal(reply.rts, true)
    assert.equal(reply.cts, true)
    assert.equal(reply.dsr, false)
    assert.equal(reply.dcd, true)
    assert.equal(reply.mode, 'ascii')
    assert.equal(reply.error, undefined)
  })

  test('a failed set is reported, not thrown', async () => {
    const { term, ws, sent } = setup()
    term.port.set = (opts, cb) => cb(new Error('rts is owned by rtscts'))
    await term.serialEvent({ cmd: 'set', rts: false }, ws)
    assert.equal(sent[0].error, 'rts is owned by rtscts')
    assert.equal(sent[0].rts, false)
  })

  test('break is a pulse: on, then off again by itself', async () => {
    const { term, ws, sets, sent } = setup()
    await term.serialEvent({ cmd: 'set', brk: true }, ws)
    assert.equal(sets[0].brk, true)
    // the toolbar never sees it lit: holding the line low is not a state
    assert.equal(sent[0].brk, false)
    assert.equal(term.signals.brk, true)
    await new Promise(resolve => setTimeout(resolve, 400))
    assert.equal(sets.at(-1).brk, false)
    assert.equal(term.signals.brk, false)
    clearTimeout(term._breakTimer)
  })

  test('send drops what is not a byte and bypasses txLineEnding', async () => {
    const { term, ws, writes } = setup()
    await term.serialEvent({ cmd: 'send', data: [0x41, 999, 'x', 1.5, 0] }, ws)
    assert.deepEqual([...writes.at(-1)], [0x41, 0])
  })

  test('a view change is drawn as ui output, not as session output', async () => {
    const { term, ws, ui, data } = setup()
    term.port.on = () => {}
    term.view.record(Buffer.from('AB'))
    await term.serialEvent({ cmd: 'view', mode: 'hex', ascii: false }, ws)
    assert.equal(data.length, 0, 'not into the log / zmodem path')
    assert.ok(ui.some(isAsciiRedraw), 'redraw on a cleared screen')
    assert.ok(ui.at(-1).toString('latin1').includes('41 42'))
  })

  test('a closed socket is not written to', async () => {
    const { term, ws, sent } = setup()
    ws.readyState = 3
    await term.serialEvent({ cmd: 'get' }, ws)
    assert.equal(sent.length, 0)
  })
})
