const { describe, test } = require('node:test')
const { setImmediate: nextTurn } = require('node:timers/promises')
const assert = require('node:assert/strict')

global.window = global.window || { xtermAddons: {} }
global.window.xtermAddons = global.window.xtermAddons || {}
global.window.store = { triggerResize () {} }
// A hidden document makes _enqueueWrite flush synchronously, so a test can
// hand output to the terminal and read the buffer straight back.
global.document = global.document || { hidden: true }

const loadModule = () => import('../../client/components/terminal/attach-addon-custom.ts')

async function expectTerminal (t, tab = {}, term = { write (data, done) { done?.() } }) {
  const { default: AttachAddon } = await loadModule()
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.ts')
  const sent = []
  const addon = new AttachAddon(term, { readyState: 1, send: data => sent.push(data) })
  const queue = new StartupQueue({
    attachAddon: addon,
    props: { tab: { type: 'ssh', ...tab }, config: {} }
  })
  term.parent = { startupQueue: queue, notifyOnData () {} }
  await addon._initBase()
  t.after(() => { queue.dispose(); addon.dispose() })
  return { queue, addon, sent }
}

test('ConPTY reports leave idle input alone without clearing a history recall', async t => {
  const { addon, sent } = await expectTerminal(t)
  addon._lastInputTime = 42
  const reports = [
    '\x1b[?1;2c', '\x1b[O', '\x1b[1;1R', '\x1b[I', '\x1b[?2;25R',
    '\x1b[?2004;1$y', '\x1b]11;rgb:20/11/1b\x1b\\', '\x1bP1$r0m\x1b\\'
  ]
  for (const report of reports) addon.sendToServer(report)
  assert.deepEqual(sent, reports)
  assert.equal(addon._lastInputTime, 42)
  assert.equal(addon._pendingInputUnknown, false)
  addon.sendToServer('\x1b[A')
  addon.sendToServer('\x1b[2;25R')
  assert.equal(addon._pendingInputUnknown, true)
})

test('xterm binary mouse reports reach the socket byte for byte', async t => {
  const { default: AttachAddon } = await loadModule()
  const term = new (require('@xterm/xterm').Terminal)()
  const sent = []
  const socket = Object.assign(new EventTarget(), { readyState: 1, send: data => sent.push(data) })
  const addon = new AttachAddon(term, socket)
  t.after(() => { addon.dispose(); term.dispose() })
  await addon.activate()
  term._core.coreService.triggerBinaryEvent('\x1b[M \x80\xff')
  assert.deepEqual(sent, [Uint8Array.of(27, 91, 77, 32, 128, 255)])
  assert.equal(addon._pendingInputLength, 0)
})

test('terminal query replies bypass the startup gate while ordinary commands stay buffered', async t => {
  const { Terminal } = require('@xterm/headless')
  const term = new Terminal({ allowProposedApi: true })
  t.after(() => term.dispose())
  const { queue, addon, sent } = await expectTerminal(t, {}, term)
  term.onData(addon.sendToServer)
  queue.inputGate.begin(addon)
  addon.sendToServer('pwd\r')
  assert.deepEqual(sent, [], '目录恢复前不发送普通命令')
  addon.writeToTerminal('\x1b[6n')
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.deepEqual(sent, ['\x1b[1;1R'], '终端查询立即得到响应，不等待目录恢复')
  assert.equal(addon._pendingInputLength, 0)
  queue.inputGate.release(addon, addon.sendToServer)
  assert.deepEqual(sent, ['\x1b[1;1R', 'pwd\r'])
})

test('a move waits for a complete UTF-8 character and a complete ANSI sequence', async t => {
  const { Terminal } = require('@xterm/headless')
  const term = new Terminal({ allowProposedApi: true })
  t.after(() => term.dispose())
  const { addon } = await expectTerminal(t, {}, term)
  addon._socket.route = 'terminals'
  const check = async (data, partial) => {
    addon.writeToTerminal(data)
    await new Promise(resolve => addon._drainOutput(resolve))
    assert.equal(addon.hasPartialOutput(), partial)
  }
  await check(Uint8Array.of(0xe4), true)
  await check(Uint8Array.of(0xb8), true)
  await check(Uint8Array.of(0xad), false)
  await check('\x1b[3', true)
  await check('1mred', false)
  const line = term.buffer.active.getLine(0)
  assert.equal(line.translateToString(true), '中red')
  assert.equal(line.getCell(2).getFgColor(), 1)
})

test('cursor queries parsed during a move reach the resuming shell exactly once', async t => {
  const { Terminal } = require('@xterm/headless')
  for (const cancel of [true, false]) {
    const term = new Terminal({ allowProposedApi: true })
    t.after(() => term.dispose())
    const { addon, sent } = await expectTerminal(t, {}, term)
    const reports = []
    term.parent.sendControl = data => reports.push(data)
    term.onData(addon.sendToServer)
    addon.writeToTerminal('\x1b[6n')
    addon._socket.moving = true
    await new Promise(resolve => addon._drainOutput(resolve))
    addon.sendToServer('ignored')
    assert.deepEqual(sent, [])
    assert.deepEqual(reports, [])
    if (cancel) {
      addon._socket.moving = false
      addon.flushMoveReports()
      addon.flushMoveReports()
    } else {
      const target = await expectTerminal(t)
      target.addon.term.parent.sendControl = data => reports.push(data)
      target.addon.restoreMoveInputState(addon.getMoveInputState())
      target.addon.flushMoveReports()
      assert.deepEqual(target.sent, [])
    }
    assert.deepEqual(reports, ['\x1b[1;1R'])
  }
})

test('Expect finds literal text anywhere in a split, colored prompt', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  const result = queue.runExpectSteps({ prompt: '[Continue?]', response: 'yes' }, addon, () => {
    addon.writeToTerminal('\x1b[3')
    addon.writeToTerminal('6mDevice\t[Con')
    addon.writeToTerminal('tinue?]\t(yes/no):\x1b[0m ')
  })
  assert.equal(await result, true)
  assert.deepEqual(sent, ['yes\r'])
})

test('Expect ignores old text and case mismatches and stops when the user types', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  addon.writeToTerminal('Ready?')
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon)
  addon.writeToTerminal('\x1b[0m')
  await Promise.resolve()
  addon.writeToTerminal('\r\nready?')
  await Promise.resolve()
  addon.writeToTerminal('\r\nReady?\x1b[2K')
  await Promise.resolve()
  assert.deepEqual(sent, [])
  addon.sendToServer('x')
  assert.equal(await result, false)
  assert.deepEqual(sent, ['x'])
})

test('Expect rechecks a split control before sending the queued response', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  const step = { prompt: 'Continue?', response: 'yes' }
  for (const [ending, expected] of [['2K', false], ['0m ', true]]) {
    const result = queue.runExpectSteps(step, addon, () => addon.writeToTerminal('\r\n\x1b[32mContinue?'))
    addon.writeToTerminal('\x1b[')
    await nextTurn()
    assert.deepEqual(sent, [])
    addon.writeToTerminal(ending)
    assert.equal(await result, expected)
  }
  assert.deepEqual(sent, ['yes\r'])
})

test('consecutive SSH Expect steps respond without a timer, even with legacy delays', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [
      { type: 'expect', prompt: ']$', response: 'start', delay: 500 },
      { type: 'expect', prompt: '[Continue?]', response: 'yes', delay: 500 }
    ]
  })
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  queue.runInitScript()
  addon.sendToServer('\x1b[I')
  addon.writeToTerminal('\x1b]0;[Continue?]\x07\x1b[?20')
  addon.writeToTerminal('04h\x1b[32m[user@host ~]$\x1b[0m ')
  await nextTurn()
  assert.deepEqual(sent, ['\x1b[I', 'start\r'])
  addon.writeToTerminal('start\r\n\x1b]633;E;start\x07\x1b]633;C\x07[Cont')
  addon.writeToTerminal('inue?] ')
  await nextTurn()
  assert.deepEqual(sent, ['\x1b[I', 'start\r', 'yes\r'])
  assert.equal(queue.running, false)
})

test('Expect ignores hidden payloads, unknown controls and cursor changes', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  queue.runExpectSteps({ prompt: ']$', response: 'start' }, addon)
  for (const line of [
    '\x1b]0;]$\x07', '\x1b]633;P;Cwd=/]$\x07', '\x1b]633;E;echo ]$\x07',
    ']$\x1b[2K', ']$\x1b[1D',
    '\x1b]99;unknown\x07]$', ']$\x1b]2;unfinished\x1b'
  ]) {
    addon.writeToTerminal('\r\n' + line)
    await nextTurn()
    assert.deepEqual(sent, [])
  }
  addon.writeToTerminal('\\')
  await nextTurn()
  assert.deepEqual(sent, ['start\r'])
})

test('the leading Expect can use a prompt split across startup', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: ']$', response: 'start' }]
  })
  addon.writeToTerminal('[user@host ~]')
  queue.runInitScript()
  addon.writeToTerminal('$ ')
  await nextTurn()
  assert.deepEqual(sent, ['start\r'])
})

test('Expect checks the buffer after xterm parses a screen switch', async t => {
  const { Terminal } = require('@xterm/headless')
  const term = new Terminal({ allowProposedApi: true })
  t.after(() => term.dispose())
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: ']$', response: 'start' }]
  }, term)
  const flush = async () => {
    await new Promise(resolve => addon._drainOutput(resolve))
    await nextTurn()
  }
  queue.runInitScript()
  addon.writeToTerminal('\x1b[?1049h\r\n[alternate]$ ')
  await flush()
  assert.equal(term.buffer.active.type, 'alternate')
  assert.deepEqual(sent, [])
  addon.writeToTerminal('\x1b[?1049l\r\n[normal]$ ')
  await flush()
  assert.equal(term.buffer.active.type, 'normal')
  assert.deepEqual(sent, ['start\r'])
})

test('Expect waits for the newest write when a resize replays older callbacks', async t => {
  const callbacks = []
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: 'Ready?', response: 'yes' }]
  }, { write: (data, done) => callbacks.push(done) })
  queue.runInitScript()
  addon.writeToTerminal('banner\r\n')
  addon.writeToTerminal('Ready?')
  callbacks[0]()
  callbacks[0]()
  await nextTurn()
  assert.deepEqual(sent, [])
  callbacks[1]()
  await nextTurn()
  assert.deepEqual(sent, ['yes\r'])
})

test('xterm replies to device queries without cancelling Expect', async t => {
  const { Terminal } = require('@xterm/headless')
  const term = new Terminal({ allowProposedApi: true })
  t.after(() => term.dispose())
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: 'Ready?', response: 'yes' }]
  }, term)
  term.onData(addon.sendToServer)
  queue.runInitScript()
  addon.writeToTerminal('\x1b[>c\x1b[5n\x1b[>q\x1b[>0q\x1bP$qm\x1b\\Ready?\x1b[6n')
  await new Promise(resolve => addon._drainOutput(resolve))
  await nextTurn()
  assert.match(sent[0], /^\u001b\[>\d+;\d+;\d+c$/) // eslint-disable-line no-control-regex
  assert.equal(sent[1], '\x1b[0n')
  assert.ok(sent[2].startsWith('\x1bP>|xterm.js('))
  assert.equal(sent[3], sent[2])
  assert.deepEqual(sent.slice(4), ['\x1bP1$r0m\x1b\\', '\x1b[1;7R', 'yes\r'])
  const result = queue.runExpectSteps({ prompt: 'Again?', response: 'yes' }, addon)
  addon.sendToServer(sent[0] + 'x')
  assert.equal(await result, false)
})

test('a modified F3 cancels Expect even though it looks like a cursor report', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon)
  addon.sendToServer('\x1b[1;2R')
  addon.writeToTerminal('Ready?')
  assert.equal(await result, false)
  assert.deepEqual(sent, ['\x1b[1;2R'])

  // The key can also arrive before a queued xterm write finishes parsing.
  const term = addon.term
  const listeners = {}
  let parsed
  term.write = (_, done) => { parsed = done }
  for (const name of ['onKey', 'onData', 'onBinary']) {
    term[name] = fn => {
      listeners[name] = fn
      return { dispose () {} }
    }
  }
  addon.socket.addEventListener = () => {}
  addon.socket.removeEventListener = () => {}
  await addon.activate()
  const pending = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon)
  addon.writeToTerminal('\r\nReady?')
  listeners.onKey({ key: '\x1b[1;2R' })
  listeners.onData('\x1b[1;2R')
  parsed()
  assert.equal(await pending, false)
  assert.deepEqual(sent, ['\x1b[1;2R', '\x1b[1;2R'])
})

test('the default empty SSH command does not hide or delay a leading Expect', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [
      { delay: 500, script: '' },
      { type: 'expect', prompt: 'Ready?', response: 'yes' }
    ]
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  addon.writeToTerminal('Ready?')
  queue.runInitScript()
  await nextTurn()
  assert.deepEqual(sent, ['yes\r'])
})

test('Expect sees the prompt drawn during cd, but never reuses it for the next step', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    startDirectory: '/tmp',
    runScripts: [
      { type: 'expect', prompt: ']$', response: 'first' },
      { type: 'expect', prompt: ']$', response: 'second' }
    ]
  })
  // 本地目录屏障会先等待首个提示符；这里单独测试后续 Expect 的匹配语义。
  queue.waitForFirstPrompt = async () => true
  addon.waitForOutputIdle = async () => true
  queue.runInitScript()
  await nextTurn()
  addon.writeToTerminal('cd /tmp\r\n\x1b]633;E;cd /tmp\x07\x1b]633;C\x07\x1b]633;D;0\x07')
  addon.writeToTerminal('\x1b]633;P;Cwd=/tmp\x07\x1b]633;A\x07[user@host tmp]$ \x1b]633;B\x07')
  await nextTurn()
  assert.match(sent[0], /cd .*\/tmp/)
  assert.deepEqual(sent.slice(1), ['first\r'])
  addon.writeToTerminal('[user@host tmp]$ ')
  await nextTurn()
  assert.deepEqual(sent.slice(1), ['first\r', 'second\r'])
})

test('Expect sees only the visible prompt after split shell integration confirmation', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: ']$', response: 'start' }]
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  queue.term.props.config.showCmdSuggestions = true
  queue.detectRemoteShell = async () => 'bash'
  queue.waitForFirstPrompt = async () => true
  addon.waitForOutputIdle = async () => true
  addon.writeToTerminal('[user@host ~]$ ')
  queue.runInitScript()
  await nextTurn()
  assert.equal(addon.outputSuppressed, true)
  addon.writeToTerminal('hidden echo\x1b[2K\x1b]633;P;')
  addon.writeToTerminal('Cwd=/tmp\x07\x1b]633;A\x07\x1b[?2004h[user@host ~]$ \x1b]633;B\x07')
  await nextTurn()
  assert.equal(queue.shellInjected, true)
  assert.deepEqual(sent.slice(1), ['start\r'])
})

test('the leading Expect cannot reuse discarded echo or a previous connection', async t => {
  const { queue, addon, sent } = await expectTerminal(t, {
    runScripts: [{ type: 'expect', prompt: ']$', response: 'start' }]
  })
  addon.startOutputSuppression()
  addon.writeToTerminal('hidden ]$')
  addon.stopOutputSuppression(true)
  queue.runInitScript()
  await nextTurn()
  assert.deepEqual(sent, [])
  addon.writeToTerminal('visible ]$')
  queue.term.attachAddon = null
  await nextTurn()
  assert.deepEqual(sent, [])
})

describe('terminal output truncation', () => {
  test('removes cursor operations after safe leading ANSI sequences', async () => {
    const { stripLeadingCursorOps } = await loadModule()
    const esc = String.fromCharCode(27)
    const safePrefix = `${esc}[?25l${esc}[31m${esc}[2J`
    const input = `${safePrefix}${esc}[50A${esc}8${esc}[uhello`

    assert.equal(stripLeadingCursorOps(input), `${safePrefix}hello`)
  })

  test('keeps a single oversized chunk within the character cap', async () => {
    const { truncateTerminalOutput } = await loadModule()
    const maxChars = 96
    const input = `old line\n${'x'.repeat(300)}`
    const result = truncateTerminalOutput(input, maxChars)

    assert.ok(result.output.length <= maxChars)
    assert.match(result.output, /output truncated/)
    assert.ok(result.output.endsWith('x'.repeat(20)))
    assert.ok(result.dropped > 0)
  })

  test('does not retain a partial multi-byte ESC sequence', async () => {
    const { truncateTerminalOutput } = await loadModule()
    const esc = String.fromCharCode(27)
    const maxChars = 80
    const input = `${'x'.repeat(200)}${esc}${'('.repeat(100)}Btail`
    const result = truncateTerminalOutput(input, maxChars)

    assert.ok(result.output.length <= maxChars)
    assert.match(result.output, /output truncated/)
    assert.ok(result.output.endsWith('tail'))
    assert.ok(!result.output.includes('(B'))
  })

  test('does not retain a partial ANSI string control sequence', async () => {
    const { truncateTerminalOutput } = await loadModule()
    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    const maxChars = 80
    const input = `${'x'.repeat(200)}${esc}]0;${'y'.repeat(100)}${bel}tail`
    const result = truncateTerminalOutput(input, maxChars)

    assert.ok(result.output.length <= maxChars)
    assert.match(result.output, /output truncated/)
    assert.ok(result.output.endsWith('tail'))
    assert.ok(!result.output.includes('y'))
  })

  test('updates the addon buffer to the capped output', async () => {
    const { default: AttachAddonCustom } = await loadModule()
    const addon = new AttachAddonCustom({}, {})
    addon._maxBufferChars = 96
    addon._writeBuffer = [`old line\n${'z'.repeat(300)}`]
    addon._bufferChars = addon._writeBuffer[0].length

    addon._dropOldestUntil()

    assert.equal(addon._writeBuffer.length, 1)
    assert.equal(addon._bufferChars, addon._writeBuffer[0].length)
    assert.ok(addon._bufferChars <= addon._maxBufferChars)
    assert.match(addon._writeBuffer[0], /output truncated/)
  })

  test('continuous cursor save and restore cannot defeat the hard cap', async t => {
    const { addon } = await expectTerminal(t, {}, { write () {} })
    addon._maxBufferChars = 100000
    addon.writeToTerminal('x'.repeat(32768))
    addon.sendToServer('\x03')
    const redraw = '\x1b7progress\x1b8'.repeat(4000)
    for (let i = 0; i < 8; i++) {
      addon.writeToTerminal(redraw)
      assert.ok(addon._bufferChars <= addon._maxBufferChars)
    }
    assert.ok(addon._droppedChars > 0)
  })
})

const makeAddon = async () => {
  const { default: AttachAddonCustom } = await loadModule()
  const written = []
  const addon = new AttachAddonCustom({ write: (s) => written.push(s) }, {})
  addon._sendData = () => {}
  return { addon, written }
}

test('Ctrl+C skips a stalled flood, keeps the in-transit prompt and accepts the next command', async t => {
  const writes = []
  const { addon, sent } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const flood = 'y\r\n'.repeat(50000)
  let received = 0
  addon.addDataTap(data => { received += data.length })
  addon.writeToTerminal(flood)
  addon.writeToTerminal(flood)
  assert.equal(writes.length, 1)
  assert.ok(writes[0].data.length <= 32768)
  assert.equal(received, flood.length * 2)
  addon.sendToServer('\x03')
  assert.deepEqual(sent, ['\x03'])
  assert.ok(addon._bufferChars <= 4096)
  addon.writeToTerminal(flood + '^C\r\nPS> ')
  writes[0].done()
  await nextTurn()
  assert.equal(writes.length, 2)
  assert.ok(writes[1].data.length <= 4096)
  assert.match(writes[1].data, /output truncated/)
  assert.ok(writes[1].data.endsWith('^C\r\nPS> '))
  writes[0].done() // synchronous resize replay
  assert.equal(addon._pendingWrite, writes[1].done)
  writes[1].done()
  addon.sendToServer('echo ready\r')
  assert.deepEqual(sent, ['\x03', 'echo ready\r'])
  const reply = 'new output\r\n'.repeat(3000) + 'ready\r\nPS> '
  addon.writeToTerminal(reply)
  writes[2].done()
  await nextTurn()
  assert.equal(writes.slice(2).map(w => w.data).join(''), reply)
})

test('local type-ahead still skips in-transit output until the next command is submitted', async t => {
  const writes = []
  const { addon, sent } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  addon.writeToTerminal('x'.repeat(80000))
  addon.sendToServer('\x03')
  addon.sendToServer('l')
  addon.writeToTerminal('x'.repeat(1500000) + '\r\n^C\r\n$ l')
  addon.sendToServer('s\r')
  const reply = 'entry\r\n'.repeat(10000) + '$ '
  addon.writeToTerminal(reply)
  for (const write of writes) {
    write.done()
    await nextTurn()
  }
  const output = writes.map(w => w.data).join('')
  assert.deepEqual(sent, ['\x03', 'l', 's\r'])
  assert.ok(output.endsWith('^C\r\n$ l' + reply))
  assert.ok(output.length <= 32768 + 4096 + reply.length)
})

test('immediate command submission skips older desktop PTY frames but keeps the whole reply', async t => {
  const writes = []
  const { addon, sent } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  addon.socket.markInputBoundary = () => {
    sent.push('boundary')
    addon.socket.pendingInputBoundaries = 1
  }
  addon.writeToTerminal('x'.repeat(80000))
  addon.sendToServer('\x03')
  addon.sendToServer('ls\r')
  assert.deepEqual(sent, ['\x03', 'boundary', 'ls\r'])
  t.mock.timers.tick(300)
  addon.writeToTerminal('y\r\n'.repeat(500000) + '^C\r\n$ ')
  assert.ok(addon._bufferChars <= 4096)
  addon.socket.pendingInputBoundaries = 0
  const reply = 'entry\r\n'.repeat(10000) + '$ '
  addon.writeToTerminal(reply)
  for (const write of writes) {
    write.done()
    await nextTurn()
  }
  assert.ok(writes.map(w => w.data).join('').endsWith('^C\r\n$ ' + reply))
})

test('only unbracketed embedded newlines submit a command during an interrupt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  for (const newline of ['\r', '\n']) {
    const writes = []
    const { addon, sent } = await expectTerminal(t, {}, {
      write: (data, done) => writes.push({ data, done })
    })
    addon.socket.markInputBoundary = () => sent.push('boundary')
    const paste = 'seq 10000' + newline + 'echo next'
    const bracketed = '\x1b[200~' + paste + '\x1b[201~'
    addon.writeToTerminal('x'.repeat(80000))
    addon.sendToServer('\x03')
    addon.sendToServer(bracketed)
    addon.sendToServer(paste)
    assert.deepEqual(sent, ['\x03', bracketed, 'boundary', paste])
    const reply = 'result\r\n'.repeat(10000)
    addon.writeToTerminal(reply)
    for (const write of writes) {
      write.done()
      await nextTurn()
    }
    assert.ok(writes.map(w => w.data).join('').endsWith(reply))
  }
})

test('repeated Ctrl+C renews the local window after the first batch has drained', async t => {
  const writes = []
  const { addon, sent } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  addon.socket.markInputBoundary = () => {
    sent.push('boundary')
    addon.socket.pendingInputBoundaries = 1
  }
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  addon.writeToTerminal('x'.repeat(150000))
  addon.sendToServer('\x03')
  for (const write of writes) {
    write.done()
    await nextTurn()
  }
  assert.equal(addon._inFlight + addon._bufferChars, 0)
  t.mock.timers.tick(200)
  addon.sendToServer('\x03')
  t.mock.timers.tick(100)
  addon.sendToServer('echo hello\r')
  for (let i = 0; i < 24; i++) addon.writeToTerminal('y\r\n'.repeat(21000))
  assert.deepEqual(sent, ['\x03', '\x03', 'boundary', 'echo hello\r'])
  assert.ok(addon._bufferChars <= 4096)
})

test('Ctrl+C preserves unparsed alternate-screen transitions across writes and SSH snapshots', async t => {
  const { Terminal } = require('@xterm/xterm')
  for (const interrupted of [false, true]) {
    const term = new Terminal()
    t.after(() => term.dispose())
    const { addon } = await expectTerminal(t, {}, term)
    addon.writeToTerminal('\x1b[?1049h' + 'A'.repeat(35000) + '\x1b[?10')
    if (interrupted) addon.sendToServer('\x03')
    addon.writeToTerminal('49l' + 'b\r\n'.repeat(15000), interrupted)
    if (!interrupted) addon.sendToServer('\x03')
    addon.writeToTerminal('ready> ')
    await new Promise(resolve => addon._drainOutput(resolve))
    assert.equal(term.buffer.active.type, 'normal')
    assert.ok(term.buffer.active.baseY > 0)
    assert.equal(addon._droppedChars, 0)
  }
})

test('Ctrl+C during a full in-flight window trims only the late burst', async t => {
  const { addon } = await expectTerminal(t, {}, { write () {} })
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  addon.writeToTerminal('x'.repeat(32768))
  assert.equal(addon._bufferChars, 0)
  addon.sendToServer('\x03')
  addon.writeToTerminal('x'.repeat(1500000) + '\r\nready> ')
  addon.sendToServer('ls\r')
  assert.ok(addon._bufferChars <= 4096)
  assert.ok(addon._writeBuffer.join('').endsWith('ready> '))
})

test('a stalled parser cannot age an in-transit burst out of the interrupt window', async t => {
  const writes = []
  const { addon } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  addon.writeToTerminal('x'.repeat(32768))
  addon.sendToServer('\x03')
  t.mock.timers.tick(10)
  addon.writeToTerminal('y\r\n'.repeat(500000) + '^C\r\nready> ')
  t.mock.timers.tick(300)
  writes[0].done()
  await nextTurn()
  assert.equal(addon._bufferChars, 0)
  assert.ok(writes[1].data.length <= 4096)
  assert.ok(writes[1].data.endsWith('ready> '))
})

test('truncation retains split cursor, paste and mouse mode resets locally and over SSH', async t => {
  for (const interrupted of [false, true]) {
    const term = new (require('@xterm/xterm').Terminal)()
    t.after(() => term.dispose())
    const { addon } = await expectTerminal(t, {}, term)
    const start = '\x1b[?25l\x1b[?1003;2004h'
    const partial = '\x1b[?2'
    addon.writeToTerminal(start + 'x'.repeat(32768 - start.length - partial.length) + partial)
    addon.writeToTerminal('5h\x1b[?1003;2004l' + 'y\r\n'.repeat(12000), interrupted)
    if (!interrupted) addon.sendToServer('\x03')
    addon.writeToTerminal('^C\r\nready> ')
    await new Promise(resolve => addon._drainOutput(resolve))
    assert.ok(addon._droppedChars > 0)
    assert.equal(term.modes.showCursor, true)
    assert.equal(term.modes.mouseTrackingMode, 'none')
    assert.equal(term.modes.bracketedPasteMode, false)
  }
})

test('truncation preserves charset, keypad and soft reset cleanup in stream order', async t => {
  for (const interrupted of [false, true]) {
    const term = new (require('@xterm/xterm').Terminal)()
    t.after(() => term.dispose())
    const { addon } = await expectTerminal(t, {}, term)
    const send = (start, end) => {
      addon.writeToTerminal(start + ' '.repeat(32768 - start.length))
      addon.writeToTerminal(end + 'y\r\n'.repeat(17500), interrupted)
      if (!interrupted) addon.sendToServer('\x03')
      addon.writeToTerminal('prompt> ')
      return new Promise(resolve => addon._drainOutput(resolve))
    }
    await send('\x1b[?25l', '\x1b[!p')
    assert.equal(term.modes.showCursor, true)
    await send('\x1b=', '\x1b>')
    assert.equal(term.modes.applicationKeypadMode, false)
    for (const reset of ['\x1b(B', '\x1b[?2h', '\x1b[?2h\x1b[?2l']) {
      await send('\x1b(0', reset)
      const b = term.buffer.active
      assert.equal(b.getLine(b.baseY + b.cursorY).translateToString(true), 'prompt> ')
    }
  }
})

test('a skipped full reset supersedes earlier modes on both interrupt paths', async t => {
  for (const interrupted of [false, true]) {
    const term = new (require('@xterm/xterm').Terminal)()
    t.after(() => term.dispose())
    const { addon } = await expectTerminal(t, {}, term)
    const start = '\x1b[?1003;2004h'
    addon.writeToTerminal(start + ' '.repeat(32768 - start.length))
    addon.writeToTerminal('\x1b[?25l\x1bc\x1b[?1h' + 'y\r\n'.repeat(17500), interrupted)
    if (!interrupted) addon.sendToServer('\x03')
    await new Promise(resolve => addon._drainOutput(resolve))
    assert.equal(term.modes.mouseTrackingMode, 'none')
    assert.equal(term.modes.bracketedPasteMode, false)
    assert.equal(term.modes.showCursor, true)
    assert.equal(term.modes.applicationCursorKeysMode, true)
  }
})

test('truncation cannot leave the new prompt inside an OSC 8 hyperlink', async t => {
  const term = new (require('@xterm/xterm').Terminal)()
  t.after(() => term.dispose())
  const { addon } = await expectTerminal(t, {}, term)
  const link = '\x1b]8;;https://example.org\x1b\\'
  addon.writeToTerminal(link + 'x'.repeat(32768) + '\x1b]8;;\x1b\\' + 'y\r\n'.repeat(17500))
  addon.sendToServer('\x03')
  addon.writeToTerminal('prompt> ')
  await new Promise(resolve => addon._drainOutput(resolve))
  const b = term.buffer.active
  assert.equal(b.getLine(b.baseY + b.cursorY).getCell(0).extended.urlId, 0)
})

test('cursor restores also restore charset and wrapping across an interrupt', async t => {
  const pairs = [['\x1b7', '\x1b8'], ['\x1b[s', '\x1b[u'], ['\x1b[?1048h', '\x1b[?1048l']]
  for (const [save, restore] of pairs) {
    for (const interrupted of [false, true]) {
      const term = new (require('@xterm/xterm').Terminal)()
      t.after(() => term.dispose())
      const { addon } = await expectTerminal(t, {}, term)
      const start = '\x1b(B' + save + '\x1b(0\x1b[?7l'
      addon.writeToTerminal(start.padEnd(32767) + restore[0])
      addon.writeToTerminal(restore.slice(1) + 'y\r\n'.repeat(12000), interrupted)
      if (!interrupted) addon.sendToServer('\x03')
      addon.writeToTerminal('prompt> ')
      await new Promise(resolve => addon._drainOutput(resolve))
      const b = term.buffer.active
      assert.equal(b.getLine(b.baseY + b.cursorY).translateToString(true), 'prompt> ')
      assert.equal(term.modes.wraparoundMode, true)
    }
  }
})

test('a parsed alternate-screen exit allows interrupting the remaining flood', async t => {
  const term = new (require('@xterm/xterm').Terminal)()
  t.after(() => term.dispose())
  const { addon } = await expectTerminal(t, {}, term)
  addon.writeToTerminal('\x1b[?1049h\x1b[?1049l' + 'x'.repeat(1000000))
  await new Promise(resolve => term.write('Y', resolve))
  assert.equal(term.buffer.active.type, 'normal')
  assert.ok(addon._bufferChars > 32768)
  addon.sendToServer('\x03')
  assert.ok(addon._bufferChars <= 4096)
})

test('overflow keeps a split alternate-screen exit even in a marked SSH backlog', async t => {
  for (const interrupted of [false, true]) {
    const term = new (require('@xterm/xterm').Terminal)()
    t.after(() => term.dispose())
    const { addon } = await expectTerminal(t, {}, term)
    addon._maxBufferChars = 120000
    const first = '\x1b[?1049h'
    const prefix = '\x1b[?10'
    addon.writeToTerminal(first + 'A'.repeat(32768 - first.length - prefix.length) + prefix)
    addon.writeToTerminal('49l' + 'n'.repeat(130000), interrupted)
    addon.sendToServer('\x03')
    addon.writeToTerminal('ready> ')
    await new Promise(resolve => addon._drainOutput(resolve))
    assert.ok(addon._droppedChars > 0)
    assert.equal(term.buffer.active.type, 'normal')
  }
})

test('SSH skips only marked backlog, preserving taps, UTF-8 and large replies immediately after Ctrl+C', async t => {
  const { default: AttachAddon } = await loadModule()
  const term = new (require('@xterm/xterm').Terminal)()
  const socket = Object.assign(new EventTarget(), { route: 'terminals', readyState: 1, send: t.mock.fn() })
  const addon = new AttachAddon(term, socket)
  term.parent = { isSsh: () => true, notifyOnData () {} }
  t.after(() => { addon.dispose(); term.dispose() })
  await addon.activate()
  const tapped = []
  addon.addDataTap(data => tapped.push(data))
  assert.equal(socket.canInterruptOutput(), true)
  term.parent.onZmodem = true
  assert.equal(socket.canInterruptOutput(), false)
  term.parent.onZmodem = false
  const writes = t.mock.method(term, 'write')
  const old = 'line\r\n'.repeat(20000)
  const reply = '新'.repeat(34000) + '\r\nready>'
  const data = Buffer.from(old + reply)
  addon.onMsg({ data: data.subarray(0, old.length + 1), interrupted: true })
  addon.onMsg({ data: data.subarray(old.length + 1) })
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.equal(tapped.join(''), old + reply)
  const output = writes.mock.calls.map(call => call.arguments[0]).join('')
  assert.match(output, /output truncated/)
  assert.ok(output.length <= 4096 + reply.length)
  assert.ok(output.endsWith(reply))
  await new Promise(resolve => term.write('\x1b[?1049h', resolve))
  assert.equal(socket.canInterruptOutput(), false)
  addon.dispose()
  assert.equal(socket.canInterruptOutput, null)
})

test('SSH snapshots still trigger automation near the start and across a chunk boundary', async t => {
  const { createTriggerManager } = await import('../../client/components/terminal/automation/index.ts')
  const { createOutputWatch } = await import('../../client/components/terminal/automation/output-watch.ts')
  const { addon } = await expectTerminal(t)
  const sent = []
  const manager = createTriggerManager({
    attachAddon: addon,
    send: data => sent.push(data),
    getTriggers: () => [{
      id: 'done',
      match: { type: 'text', value: 'job complete' },
      action: { type: 'send', value: 'received' },
      sendEnter: true,
      mode: 'repeat'
    }]
  })
  t.after(() => manager.dispose())
  const watch = createOutputWatch()
  t.after(addon.addDataTap(watch.push))
  const { found } = watch.watch('first result')
  const header = 'first result\r\njob complete\r\n'
  const data = header.padEnd(32764, '.') + 'job complete\r\n' + 'log\r\n'.repeat(41000)
  addon.writeToTerminal(data, true)
  assert.deepEqual(sent, ['received\r', 'received\r'])
  await found
  assert.ok(addon._droppedChars > 0)
})

test('a truncated flood cannot leave the next prompt inside a split OSC', async t => {
  const { Terminal } = require('@xterm/xterm')
  const term = new Terminal()
  t.after(() => term.dispose())
  const { addon } = await expectTerminal(t, {}, term)
  const prefix = '\x1b]0;'
  addon.writeToTerminal('x'.repeat(32768 - prefix.length) + prefix + 'title\x07' + 'y\r\n'.repeat(30000))
  addon.sendToServer('\x03')
  addon.writeToTerminal('ready> ')
  await new Promise(resolve => addon._drainOutput(resolve))
  const b = term.buffer.active
  assert.equal(b.getLine(b.baseY + b.cursorY).translateToString(true), 'ready> ')
})

test('ordinary bursts drain in order without splitting surrogate pairs or losing data on resize', async t => {
  const writes = []
  const { addon } = await expectTerminal(t, {}, {
    write: (data, done) => writes.push({ data, done })
  })
  const text = 'x'.repeat(32767) + '😀' + '中文'.repeat(50000)
  addon.writeToTerminal(text)
  addon.writeToTerminal('tail')
  assert.equal(writes[0].data, 'x'.repeat(32767))
  for (const w of writes) {
    assert.ok(w.data.length <= 32768 && w.data.isWellFormed())
    w.done()
    w.done()
    await nextTurn()
  }
  assert.equal(writes.map(w => w.data).join(''), text + 'tail')
  assert.equal(addon._pendingWrite, null)
  assert.equal(addon._bufferChars, 0)
})

test('Ctrl+C preserves small output and alternate-screen repaints', async t => {
  for (const type of ['normal', 'alternate']) {
    const writes = []
    const { addon, sent } = await expectTerminal(t, {}, {
      buffer: { active: { type } },
      write: data => writes.push(data)
    })
    const text = 'z'.repeat(type === 'alternate' ? 120000 : 44000)
    addon.writeToTerminal(text)
    addon.sendToServer('\x03')
    addon.onMsg({ data: '{"action":"session-exit"}' })
    assert.deepEqual(sent, ['\x03'])
    assert.equal(writes.join(''), text)
  }
})

test('a rejected write does not block the next prompt', async t => {
  const writes = []
  const { addon } = await expectTerminal(t, {}, {
    write (data, done) {
      if (data.length > 1024) throw new Error('write rejected')
      writes.push(data)
      done()
    }
  })
  assert.throws(() => addon.writeToTerminal('x'.repeat(32768)), /write rejected/)
  addon.writeToTerminal('ready> ')
  assert.deepEqual(writes, ['ready> '])
  assert.equal(addon._pendingWrite, null)
})

test('PowerShell ignores a prompt queued before the interrupt', async t => {
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const term = new (require('@xterm/xterm').Terminal)()
  t.after(() => term.dispose())
  const { addon, sent } = await expectTerminal(t, {}, term)
  term.parent.cmdAddon = new CommandTrackerAddon()
  term.loadAddon(term.parent.cmdAddon)
  term.parent.cmdAddon.powerShellVersion = '5.1'
  addon.isWindowsShell = true
  const send = addon.socket.send
  addon.socket.send = data => {
    if (!addon.holdInterruptInput?.(data, send)) send(data)
  }
  const prompt = '\x1b]633;A\x07PS> '
  addon.writeToTerminal(prompt + 'previous\r\n' + 'x'.repeat(80000))
  addon.sendToServer('\x03')
  addon.sendToServer('echo next\r')
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.deepEqual(sent, ['\x03'])
  addon.writeToTerminal(prompt)
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.deepEqual(sent, ['\x03', 'echo next\r'])
})

test('PowerShell type-ahead after a flood waits for its own prompt and can be cancelled', async t => {
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const { addon, sent } = await expectTerminal(t)
  const tracker = new CommandTrackerAddon()
  tracker.powerShellVersion = '5.1'
  addon.term.parent.cmdAddon = tracker
  addon.isWindowsShell = true
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const send = addon.socket.send
  addon.socket.send = data => {
    if (!addon.holdInterruptInput?.(data, send)) send(data)
  }
  const interrupt = () => {
    addon.writeToTerminal('x'.repeat(80000))
    addon.sendToServer('\x03')
    addon.sendToServer('ec')
    addon.sendToServer('ho ok\r')
  }
  interrupt()
  assert.equal(addon.canSuspendForMove(), false)
  addon.sendToServer('\x1b[1;1R')
  assert.deepEqual(sent.splice(0), ['\x03', '\x1b[1;1R'])
  tracker._handleOsc633('A')
  assert.deepEqual(sent.splice(0), ['ec', 'ho ok\r'])
  assert.equal(addon.canSuspendForMove(), true)

  // The first prompt may have rendered between two rapid interrupts.
  await nextTurn()
  assert.equal(addon._inFlight + addon._bufferChars, 0)
  addon.sendToServer('\x03')
  addon.sendToServer('again\r')
  assert.deepEqual(sent.splice(0), ['\x03'])
  tracker._handleOsc633('A')
  assert.deepEqual(sent, [])
  t.mock.timers.tick(250)
  assert.deepEqual(sent.splice(0), ['again\r'])

  interrupt()
  addon.sendToServer('\x03')
  addon.sendToServer('next\r')
  tracker._handleOsc633('A')
  assert.deepEqual(sent.splice(0), ['\x03', '\x03'])
  tracker._handleOsc633('A')
  assert.deepEqual(sent, [])
  t.mock.timers.tick(250)
  assert.deepEqual(sent.splice(0), ['next\r'])

  interrupt()
  assert.equal(addon.canSuspendForMove(), false)
  t.mock.timers.tick(300)
  assert.deepEqual(sent.splice(0), ['\x03', 'ec', 'ho ok\r'])
  assert.equal(addon.canSuspendForMove(), true)

  interrupt()
  addon.socket.port = {}
  tracker._handleOsc633('A')
  assert.deepEqual(sent.splice(0), ['\x03'])

  interrupt()
  addon.dispose()
  tracker._handleOsc633('A')
  t.mock.timers.tick(300)
  assert.deepEqual(sent, ['\x03'])
})

test('drain waits for queued writes and exit sends the final coalesced text', async t => {
  const { default: AttachAddon } = await loadModule()
  const writes = []
  const addon = new AttachAddon({ write: (data, done) => writes.push({ data, done }) }, {})
  const hidden = document.hidden
  t.after(() => { document.hidden = hidden; addon.dispose() })
  document.hidden = false
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  addon.writeToTerminal('first')
  addon.writeToTerminal('second')
  assert.equal(writes.length, 1)
  const parsed = t.mock.fn()
  addon._drainOutput(parsed)
  assert.equal(writes.map(w => w.data).join(''), 'firstsecond')
  assert.equal(parsed.mock.callCount(), 0)
  writes.at(-1).done()
  assert.equal(parsed.mock.callCount(), 1)
  addon.writeToTerminal('last')
  addon.onMsg({ data: '{"action":"session-exit"}' })
  assert.equal(writes.at(-1).data, 'last')
  t.mock.timers.tick(100)
  assert.equal(writes.map(w => w.data).join(''), 'firstsecondlast')
})

test('a drain inside an OSC title does not highlight its continuation as screen text', async t => {
  const { Terminal } = require('@xterm/xterm')
  const { default: AttachAddon } = await loadModule()
  const { KeywordHighlighterAddon } = await import('../../client/components/terminal/highlight-addon.ts')
  const term = new Terminal()
  term.loadAddon(new KeywordHighlighterAddon([{ keyword: 'server' }], undefined, true))
  const addon = new AttachAddon(term, {})
  t.after(() => { addon.dispose(); term.dispose() })
  const titles = []
  term.onTitleChange(title => titles.push(title))
  addon.writeToTerminal('a'.repeat(32768))
  addon.writeToTerminal('b'.repeat(32759) + '\r\n\x1b]0;my-')
  const drained = new Promise(resolve => addon._drainOutput(resolve))
  addon.writeToTerminal('server\x07ok')
  await drained
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.deepEqual(titles, ['my-server'])
  const b = term.buffer.active
  assert.equal(b.getLine(b.baseY + b.cursorY).translateToString(true), 'ok')
})

test('resizing with a pending drain preserves the acknowledgement and following text', async t => {
  const { Terminal } = require('@xterm/xterm')
  const { default: AttachAddon } = await loadModule()
  const term = new Terminal()
  const addon = new AttachAddon(term, {})
  t.after(() => { addon.dispose(); term.dispose() })
  const parsed = t.mock.fn()
  addon.writeToTerminal('before')
  addon._drainOutput(parsed)
  addon.writeToTerminal('after')
  term.resize(term.cols + 1, term.rows)
  assert.equal(parsed.mock.callCount(), 1)
  assert.equal(term.buffer.active.getLine(0).translateToString(true), 'beforeafter')
})

test('moving waits for the last byte of a multibyte character without flushing the decoder', async t => {
  for (const [encoding, bytes] of [
    ['utf-16le', [0x41, 0]],
    ['utf-16le', [0x3d, 0xd8, 0, 0xde]],
    ['utf-16be', [0xd8, 0x3d, 0xde, 0]],
    ['gbk', [0xd6, 0xd0]],
    ['gb18030', [0x81, 0x30, 0x81, 0x30]],
    ['big5', [0xa4, 0xa4]],
    ['shift-jis', [0x82, 0xa0]],
    ['euc-jp', [0xa4, 0xa2]],
    ['euc-kr', [0xb0, 0xa1]]
  ]) {
    const { addon, written } = await makeAddon()
    t.after(() => addon.dispose())
    addon._socket.route = 'terminals'
    addon.decoder = new TextDecoder(encoding)
    const data = Uint8Array.from(bytes)
    for (let i = 0; i < data.length; i++) {
      addon.onMsg({ data: data.subarray(i, i + 1) })
      assert.equal(addon.hasPartialOutput(), i < data.length - 1, encoding + ' byte ' + i)
    }
    addon.onMsg({ data })
    assert.equal(addon.hasPartialOutput(), false)
    assert.equal(written.join(''), new TextDecoder(encoding).decode(data).repeat(2))
  }
})

test('an ANSI prompt in ISO-2022-JP leaves a drained terminal ready to move', async t => {
  const { Terminal } = require('@xterm/headless')
  const term = new Terminal({ allowProposedApi: true })
  t.after(() => term.dispose())
  const { addon } = await expectTerminal(t, {}, term)
  addon._socket.route = 'terminals'
  addon.decoder = new TextDecoder('iso-2022-jp')
  addon.onMsg({ data: Buffer.from('\x1b[31mred\x1b[0m $ ') })
  addon.onMsg({ data: Buffer.from('plain ASCII') })
  await new Promise(resolve => addon._drainOutput(resolve))
  assert.equal(addon.canSuspendForMove(), true)
})

test('only valid ISO-2022-JP designations change the shift state across packets', async t => {
  const { addon } = await makeAddon()
  t.after(() => addon.dispose())
  addon._socket.route = 'terminals'
  addon.decoder = new TextDecoder('iso-2022-jp')
  const check = (part, ready) => {
    addon.onMsg({ data: Buffer.from(part) })
    assert.equal(addon.canSuspendForMove(), ready, JSON.stringify(part))
  }
  check('\x1b', false)
  check('[0m', true)
  check('\x1b(', false)
  check('0', true)
  check('\x1b$', false)
  check('A', true)
  for (const shift of ['(I', '(J', '$@', '$B']) {
    check('\x1b', false)
    check(shift[0], false)
    check(shift[1] + '\x1b[0m', false)
    check('\x1b', false)
    check('[31m', false)
    check('\x1b(B\x1b[0m', true)
  }
})

test('an ISO-2022-JP shift blocks moves until an ASCII reset or a decoder change', async t => {
  const { addon, written } = await makeAddon()
  t.after(() => addon.dispose())
  addon._socket.route = 'terminals'
  addon.decoder = new TextDecoder('iso-2022-jp')
  for (const part of ['\x1b$B', '$"', '\x1b', '(']) {
    addon.onMsg({ data: Buffer.from(part) })
    assert.equal(addon.hasPartialOutput(), true)
  }
  addon.onMsg({ data: Buffer.from('BA') })
  assert.equal(addon.hasPartialOutput(), false)
  assert.equal(written.join(''), 'あA')
  addon.onMsg({ data: Buffer.from('\x1b$B') })
  assert.equal(addon.hasPartialOutput(), true)
  addon.decoder = new TextDecoder('windows-1250')
  addon.onMsg({ data: Buffer.from('B') })
  assert.equal(addon.hasPartialOutput(), false)
})

test('serial encoding replies separate in-flight bytes from newly encoded output', async () => {
  const { addon, written } = await makeAddon()
  addon.decoder = new TextDecoder('gbk')
  addon.onMsg({ data: Uint8Array.of(0xbe) })
  addon.onMsg({ data: Uint8Array.of(0xc9) })
  addon.onMsg({ data: JSON.stringify({ action: 'serial-encoding', encode: 'utf-8' }) })
  addon.onMsg({ data: Buffer.from('新') })
  assert.equal(written.join(''), '旧新')
})

describe('passive startup screen classification input', () => {
  test('keeps only visible startup output, capped and cleared on dispose', async () => {
    const { addon } = await makeAddon()
    addon.writeToTerminal('Huawei Versatile Routing Platform Software\r\n<HUAWEI>')
    assert.match(addon.getStartupOutput(), /<HUAWEI>/)
    addon.startOutputSuppression(10000, () => {}, true)
    addon.writeToTerminal('hidden script output')
    assert.ok(!addon.getStartupOutput().includes('hidden script output'))
    addon.stopOutputSuppression(true)
    addon.writeToTerminal('x'.repeat(40000))
    assert.ok(addon.getStartupOutput().length <= 32768)
    addon.dispose()
    assert.equal(addon.getStartupOutput(), '')
  })
})

describe('output suppression', () => {
  test('a second suppression replaces the first instead of overlapping', async () => {
    const { addon } = await makeAddon()
    const ended = []
    // keepalive-style short window, then the long shell-integration one
    addon.startOutputSuppression(200, () => ended.push('first'), true)
    addon.startOutputSuppression(1000, () => ended.push('second'), true)

    // the replaced window is released right away, the new one is still armed
    assert.deepEqual(ended, ['first'])

    await new Promise(resolve => setTimeout(resolve, 400))

    // the stale 200ms timer must NOT have ended the new window early
    assert.deepEqual(ended, ['first'])
    assert.equal(addon.outputSuppressed, true)

    addon.stopOutputSuppression(true)
    assert.deepEqual(ended, ['first', 'second'])
  })

  test('dispose releases a pending suppression callback', async () => {
    const { addon } = await makeAddon()
    let released = false
    addon.startOutputSuppression(10000, () => {
      released = true
    }, true)

    addon.dispose()

    assert.equal(released, true)
    assert.equal(addon.suppressTimeout, null)
    assert.equal(addon.outputSuppressed, false)
  })

  // The startup queue marks the injection successful only when the window
  // ended because OSC 633 proved the integration is live - a timeout must
  // stay distinguishable, or a failed injection is never retried.
  test('the end callback is told when OSC 633 confirmed the window', async () => {
    const { addon } = await makeAddon()
    const endings = []
    addon.startOutputSuppression(10000, confirmed => endings.push(confirmed), true)

    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    addon.writeToTerminal(`${esc}]633;P;Cwd=/tmp${bel}`)

    assert.deepEqual(endings, [true])
    assert.equal(addon.outputSuppressed, false)
  })

  test('a timeout ends the window without confirming', async () => {
    const { addon } = await makeAddon()
    const endings = []
    addon.startOutputSuppression(50, confirmed => endings.push(confirmed), true)

    await new Promise(resolve => setTimeout(resolve, 150))

    assert.deepEqual(endings, [false])
    assert.equal(addon.outputSuppressed, false)
  })

  // The pty splits output at arbitrary byte boundaries: the prefix, payload
  // and terminator of an OSC 633 frame can each land in a different chunk.
  // Every split point of a complete cwd frame must still confirm.
  test('recognises a cwd frame split at any byte boundary (BEL and ST)', async () => {
    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    const frames = [
      `${esc}]633;P;Cwd=/tmp${bel}`,
      `${esc}]633;P;Cwd=/tmp${esc}\\`
    ]
    for (const frame of frames) {
      for (let k = 1; k < frame.length; k++) {
        const { addon, written } = await makeAddon()
        const endings = []
        addon.startOutputSuppression(10000, c => endings.push(c), true)
        addon.writeToTerminal(frame.slice(0, k))
        assert.equal(addon.outputSuppressed, true, `split ${k}: frame not complete yet`)
        addon.writeToTerminal(frame.slice(k))
        assert.deepEqual(endings, [true], `split ${k}: complete frame confirms`)
        assert.ok(written.join('').includes('633;P;Cwd=/tmp'), `split ${k}: frame reaches the screen`)
      }
    }
  })

  test('recognises a frame split three ways, with echo around it', async () => {
    const { addon, written } = await makeAddon()
    const endings = []
    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    addon.writeToTerminal('echo of the typed script ' + esc + ']6')
    addon.writeToTerminal('33;P;Cw')
    addon.writeToTerminal('d=/home/user' + bel + esc + ']633;A' + bel)
    assert.deepEqual(endings, [true])
    assert.ok(written.join('').includes('633;P;Cwd=/home/user'))
    assert.ok(!written.join('').includes('echo of the typed script'), 'the echo stays hidden')
  })

  test('an unterminated prefix is not a confirmation', async () => {
    const { addon } = await makeAddon()
    const endings = []
    const esc = String.fromCharCode(27)
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    addon.writeToTerminal(`${esc}]633;P;Cwd=/tmp`) // no terminator yet
    assert.deepEqual(endings, [])
    assert.equal(addon.outputSuppressed, true)
    // ... and the terminator arriving later completes the carried frame
    addon.writeToTerminal(String.fromCharCode(7))
    assert.deepEqual(endings, [true])
  })

  test('shows a prompt marker immediately and confirms a later split cwd', async () => {
    const { addon, written } = await makeAddon()
    const endings = []
    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    const start = `${esc}]633;A${bel}`
    const cwd = `${esc}]633;P;Cwd=/home${bel}`
    addon.writeToTerminal('hidden echo' + start + cwd.slice(0, 3))
    assert.deepEqual(endings, [])
    assert.equal(written.join(''), '\r\n' + start + cwd.slice(0, 3))
    assert.equal(addon.outputSuppressed, false)
    addon.writeToTerminal(cwd.slice(3))
    assert.deepEqual(endings, [true])
    assert.equal(written.join(''), '\r\n' + start + cwd)
  })

  // The integration script makes the shell draw its prompt again. With no
  // other visible output in between, that redraw belongs on the prompt line
  // that is already on screen (erasing it first), not on a new line: the old
  // `\r\n` prefix left two identical prompts after every local startup.
  test('the integration prompt redraw replaces the visible prompt line', async () => {
    const { Terminal } = require('@xterm/headless')
    const { default: AttachAddon } = await loadModule()
    const term = new Terminal({ allowProposedApi: true, cols: 80, rows: 12 })
    const addon = new AttachAddon(term, { readyState: 1, send: () => {} })
    const nextParsed = () => new Promise(resolve => {
      const sub = term.onWriteParsed(() => {
        sub.dispose()
        resolve()
      })
    })
    try {
      const initial = nextParsed()
      term.write('jeff@Jeff Macbook Pro Downloads % ')
      await initial
      addon.startOutputSuppression(10000, () => {}, true)
      const parsed = nextParsed()
      // The hidden echo of the injected script, then the shell's prompt
      // repaint preceded by its OSC 633 cwd/prompt frames.
      addon.writeToTerminal(' eval x\r\n')
      addon.writeToTerminal(
        '\x1b]633;P;Cwd=/Users/jeff/Downloads\x07\x1b]633;A\x07' +
        '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jjeff@Jeff Macbook Pro Downloads % '
      )
      await parsed
      const buffer = term.buffer.active
      const lines = Array.from({ length: buffer.length }, (_, y) => {
        return buffer.getLine(y)?.translateToString(true).trimEnd() || ''
      })
      const prompts = lines.filter(line => line.endsWith('Downloads %'))
      assert.equal(prompts.length, 1, JSON.stringify(lines))
      assert.equal(lines.filter(Boolean).length, 1, 'no stale prompt rows')
    } finally {
      addon.dispose()
      term.dispose()
    }
  })

  test('an empty cwd payload does not confirm', async () => {
    const { addon } = await makeAddon()
    const endings = []
    const esc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    addon.startOutputSuppression(50, c => endings.push(c), true)
    addon.writeToTerminal(`${esc}]633;P;Cwd=${bel}`)
    assert.deepEqual(endings, [])
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(endings, [false])
  })

  test('an interrupted cwd cannot borrow the terminator of a title sequence', async () => {
    for (const interrupt of ['\x1b]0;', '\x18', '\x1a']) {
      const { addon } = await makeAddon()
      const endings = []
      addon.startOutputSuppression(10000, c => endings.push(c), true)
      addon.writeToTerminal('\x1b]633;P;Cwd=')
      addon.writeToTerminal(interrupt + 'title\x07')
      assert.deepEqual(endings, [])
      addon.writeToTerminal('\x1b]633;P;Cwd=/real\x07')
      assert.deepEqual(endings, [true])
    }
  })

  test('a new window does not inherit the previous partial frame', async () => {
    const { addon } = await makeAddon()
    const endings = []
    const esc = String.fromCharCode(27)
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    addon.writeToTerminal(`${esc}]633;P;Cwd=/old`)
    addon.stopOutputSuppression(true)
    assert.deepEqual(endings, [false])
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    // completing the OLD frame must not confirm the new window
    addon.writeToTerminal(`x${String.fromCharCode(7)}`)
    assert.deepEqual(endings, [false], 'no new end callback fired')
    assert.equal(addon.outputSuppressed, true)
  })

  // A password prompt arriving inside the injection window used to be
  // swallowed, then "recovered" with a stray Enter - submitting an empty
  // password. It must stay visible and end the window unconfirmed.
  test('a password prompt inside the window is kept visible, unconfirmed', async () => {
    const { addon, written } = await makeAddon()
    const endings = []
    const tap = []
    addon.addDataTap(data => tap.push(data))
    addon.startOutputSuppression(10000, c => endings.push(c), true)
    addon.writeToTerminal('some buffered echo\n')
    addon.writeToTerminal('Pass')
    addon.writeToTerminal('word: ')
    assert.deepEqual(tap, ['Password: '], 'only the released prompt reaches triggers')
    assert.deepEqual(endings, [false], 'no confirmation from a password prompt')
    assert.equal(addon.outputSuppressed, false)
    assert.equal(addon._passwordPromptDetected, true)
    const all = written.join('')
    assert.ok(all.includes('Password: '), 'the prompt reaches the screen')
    assert.ok(all.includes('some buffered echo'), 'buffered output is released, not discarded')
  })

  test('onInitialData does not wait on a disposed addon', async () => {
    const { addon } = await makeAddon()
    let called = false
    addon.dispose()
    addon.onInitialData(() => {
      called = true
    })
    assert.equal(called, false)
  })
})

describe('waitForOutputIdle', () => {
  test('resolves once output stops', async () => {
    const { addon } = await makeAddon()
    addon._lastDataTime = Date.now()
    const quiet = addon.waitForOutputIdle({ idleMs: 100, timeoutMs: 2000 })
    const result = await quiet
    assert.equal(result, true)
  })

  test('times out instead of hanging while output keeps flowing', async () => {
    const { addon } = await makeAddon()
    const pusher = setInterval(() => {
      addon._lastDataTime = Date.now()
    }, 20)
    const result = await addon.waitForOutputIdle({ idleMs: 400, timeoutMs: 300 })
    clearInterval(pusher)
    assert.equal(result, false)
  })

  test('resolves immediately once disposed', async () => {
    const { addon } = await makeAddon()
    const pending = addon.waitForOutputIdle({ idleMs: 500, timeoutMs: 5000 })
    addon.dispose()
    assert.equal(await pending, false)
  })
})

// The client half of session keepalive — the same switch the session
// toolbar heartbeat icon and the MCP set_electerm_terminal_keepalive tool
// drive. The server half (writing \n to the PTY) lives in session-server.js.
describe('session keepalive', () => {
  // Minimal terminal. xterm parses writes asynchronously and exposes the
  // parsed buffer through term.buffer.active, which the keepalive guard reads
  // back to see what is actually on the input line.
  const makeTerm = (text = '') => {
    const state = { text, row: 0, type: 'normal' }
    const term = {
      write: (data, cb) => { cb && cb() },
      buffer: {
        get active () {
          return {
            type: state.type,
            baseY: 0,
            cursorY: state.row,
            getLine: (row) => row === state.row
              ? { translateToString: () => state.text }
              : null
          }
        }
      }
    }
    return { term, state }
  }

  const makeKeepaliveAddon = async ({ line = '' } = {}) => {
    const { default: AttachAddonCustom } = await loadModule()
    const sent = []
    const socket = { readyState: 1 /* OPEN */, send: (s) => sent.push(s) }
    const { term, state } = makeTerm(line)
    const addon = new AttachAddonCustom(term, socket)
    addon._sendData = () => {}
    return { addon, sent, state, term }
  }

  const goIdle = (addon) => {
    const idle = Date.now() - addon._keepaliveInterval - 1000
    addon._lastDataTime = idle
    addon._lastInputTime = idle
  }

  test('setKeepalive arms and disarms the interval, idempotently', async () => {
    const { addon } = await makeKeepaliveAddon()
    try {
      assert.equal(addon._keepaliveTimer, null, 'starts disarmed')

      addon.setKeepalive(true)
      assert.ok(addon._keepaliveTimer, 'enabling must arm the timer')

      // _startKeepalive() clears before arming, so a repeat enable leaves
      // exactly one live timer rather than stacking a second one.
      addon.setKeepalive(true)
      assert.ok(addon._keepaliveTimer, 'still armed after a repeat enable')

      addon.setKeepalive(false)
      assert.equal(addon._keepaliveTimer, null, 'disabling must clear the timer')

      addon.setKeepalive(false)
      assert.equal(addon._keepaliveTimer, null, 'disabling twice is a no-op')
    } finally {
      addon.dispose()
    }
  })

  test('a moved session never submits pending input or an authentication prompt on keepalive', async () => {
    for (const prepare of [
      addon => addon.sendToServer('not submitted'),
      addon => { addon._passwordPromptDetected = true },
      addon => { addon._lastOutputLine = 'Verification code: ' }
    ]) {
      const { addon: source } = await makeKeepaliveAddon()
      const { addon, sent } = await makeKeepaliveAddon()
      try {
        prepare(source)
        addon.restoreMoveInputState(source.getMoveInputState())
        addon._recordLineBaseline()
        goIdle(addon)
        addon._checkKeepalive()
        assert.deepEqual(sent, [])
      } finally {
        source.dispose()
        addon.dispose()
      }
    }
  })

  test('keepalive recognizes authentication prompts split across a move', async () => {
    for (const [prefix, rest] of [['Pass', 'word: '], ['Verification ', 'code:\r\n']]) {
      const { addon: source } = await makeKeepaliveAddon({ line: prefix })
      const { addon, sent } = await makeKeepaliveAddon({ line: (prefix + rest).trimEnd() })
      try {
        source.writeToTerminal(prefix)
        addon.restoreMoveInputState(source.getMoveInputState())
        addon.writeToTerminal(rest)
        goIdle(addon)
        addon._checkKeepalive()
        assert.deepEqual(sent, [])
        assert.ok(addon._isAuthPrompt())
      } finally {
        source.dispose()
        addon.dispose()
      }
    }
  })

  test('delayed echo of history recall after moving is not mistaken for an idle prompt', async () => {
    const { addon: source } = await makeKeepaliveAddon({ line: '$ ' })
    const { addon, sent, state } = await makeKeepaliveAddon()
    try {
      source.writeToTerminal('$ ')
      source.sendToServer('\x1b[A')
      addon.restoreMoveInputState(source.getMoveInputState())
      state.text = '$ echo recalled'
      addon.writeToTerminal('echo recalled')
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [])
    } finally {
      source.dispose()
      addon.dispose()
    }
  })

  test('rejected input during a cancelled move does not clear the hidden line', async t => {
    const { addon, sent } = await expectTerminal(t)
    addon.sendToServer('hidden')
    addon._socket.moving = true
    addon.sendToServer('\x03')
    addon._sendData('\r')
    addon._socket.moving = false
    goIdle(addon)
    addon._checkKeepalive()
    assert.deepEqual(sent, ['hidden'])
  })

  test('an idle session sends a keepalive frame over the socket', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [JSON.stringify({ action: 'keepalive' })])
    } finally {
      addon.dispose()
    }
  })

  test('keepalive waits for a pending clipboard image paste', async () => {
    const { addon, sent, term } = await makeKeepaliveAddon()
    try {
      goIdle(addon)
      term.parent = { invalidateImagePaste: () => {} }
      addon._checkKeepalive()
      assert.deepEqual(sent, [])
      term.parent.invalidateImagePaste = null
      addon._checkKeepalive()
      assert.deepEqual(sent, [JSON.stringify({ action: 'keepalive' })])
    } finally {
      addon.dispose()
    }
  })

  test('a session that just produced output stays quiet', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      addon._lastDataTime = Date.now()
      addon._lastInputTime = Date.now()
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'recent output must suppress the keepalive')
    } finally {
      addon.dispose()
    }
  })

  test('a typed but unsubmitted command is never submitted by the keepalive', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      addon.sendToServer('rm -rf ./bu')
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'a newline would run the half-typed command')

      addon.sendToServer('\r')
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [JSON.stringify({ action: 'keepalive' })], 'an empty line is safe again')
    } finally {
      addon.dispose()
    }
  })

  test('an erased or cancelled line lets the keepalive run again', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      addon.sendToServer('l')
      addon.sendToServer('\x7f')
      goIdle(addon)
      addon._checkKeepalive()
      assert.equal(sent.length, 1, 'backspaced back to an empty line')

      addon.stopOutputSuppression() // end the first keepalive's echo suppression
      addon.sendToServer('\x1b[A') // history recall: line content unknown
      goIdle(addon)
      addon._checkKeepalive()
      assert.equal(sent.length, 1, 'a recalled command must not be submitted')

      addon.sendToServer('\x03')
      goIdle(addon)
      addon._checkKeepalive()
      assert.equal(sent.length, 2, 'Ctrl+C clears the line')
    } finally {
      addon.dispose()
    }
  })

  test('a cursor key on an empty prompt does not disable the keepalive', async () => {
    const { addon, sent, state } = await makeKeepaliveAddon({ line: '$ ' })
    try {
      addon.writeToTerminal('$ ') // the shell drew its prompt, nothing typed
      addon.sendToServer('\x1b[D') // Left arrow
      addon.sendToServer('\x7f'.repeat(8)) // and clear whatever might be left
      goIdle(addon)
      addon._checkKeepalive()
      assert.equal(sent.length, 1, 'the line is still empty, a newline is safe')
      assert.equal(state.text, '$ ')
    } finally {
      addon.dispose()
    }
  })

  test('a recalled command stays on the line even though no key typed it', async () => {
    const { addon, sent, state } = await makeKeepaliveAddon({ line: '$ ' })
    try {
      addon.writeToTerminal('$ ')
      addon.sendToServer('\x1b[A') // Up: readline recalls a whole command
      state.text = '$ rm -rf ./build'
      addon.writeToTerminal('rm -rf ./build\n')
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'a recalled command must not be submitted')
    } finally {
      addon.dispose()
    }
  })

  test('erasing a recalled command lets the keepalive run again', async () => {
    const { addon, sent, state } = await makeKeepaliveAddon({ line: '$ ' })
    try {
      addon.writeToTerminal('$ ')
      addon.sendToServer('\x1b[A')
      state.text = '$ rm -rf ./build'
      addon.writeToTerminal('\r$ rm -rf ./build')

      state.text = '$ ' // Ctrl+U: readline clears the line
      addon.sendToServer('\x15')
      addon.writeToTerminal('\r$ ')
      goIdle(addon)
      addon._checkKeepalive()
      assert.equal(sent.length, 1, 'the screen shows a bare prompt again')
    } finally {
      addon.dispose()
    }
  })

  test('no keepalive while the command wrapped onto another row', async () => {
    const { addon, sent, state } = await makeKeepaliveAddon({ line: '$ ' })
    try {
      addon.writeToTerminal('$ ')
      addon.sendToServer('echo ' + 'x'.repeat(200))
      // A wrapped line puts the cursor on a later row; the baseline row no
      // longer matches, which is what a long typed command looks like.
      state.row = 3
      state.text = 'xxxxxxxx'
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [])
    } finally {
      addon.dispose()
    }
  })

  test('no keepalive while a full-screen app owns the alternate screen', async () => {
    const { addon, sent, state } = await makeKeepaliveAddon({ line: '' })
    try {
      state.type = 'alternate' // vim / less / top
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'a newline there inserts a line or pages forward')
    } finally {
      addon.dispose()
    }
  })

  test('keepalive resumes after a moved full-screen app exits unless input is pending', async t => {
    const { Terminal } = require('@xterm/headless')
    const fullScreen = async () => {
      const term = new Terminal({ allowProposedApi: true })
      t.after(() => term.dispose())
      const result = await expectTerminal(t, {}, term)
      result.addon.writeToTerminal('\x1b[?1049hRunning')
      await new Promise(resolve => result.addon._drainOutput(resolve))
      return result
    }
    for (const input of ['', 'hidden', '\x1b[A']) {
      const { addon: source } = await fullScreen()
      if (input) source.sendToServer(input)
      const { addon, sent } = await fullScreen()
      addon.restoreMoveInputState(source.getMoveInputState())
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [])
      addon.writeToTerminal('\x1b[?1049l\r\n$ ')
      await new Promise(resolve => addon._drainOutput(resolve))
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent.map(frame => JSON.parse(frame)), input ? [] : [{ action: 'keepalive' }])
    }
  })

  test('no keepalive while a password prompt is waiting', async () => {
    const { addon, sent } = await makeKeepaliveAddon({ line: 'Password: ' })
    try {
      addon.writeToTerminal('Password: ')
      assert.equal(addon._passwordPromptDetected, true)
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'a newline would submit an empty password')
    } finally {
      addon.dispose()
    }
  })

  test('binary input is forwarded instead of throwing', async () => {
    const { addon } = await makeKeepaliveAddon({ line: '$ ' })
    const forwarded = []
    addon._sendData = (data) => forwarded.push(data)
    try {
      // The onBinary adapter forwards X10 mouse reports as byte arrays.
      const report = new Uint8Array([27, 91, 77, 32, 33, 33])
      assert.doesNotThrow(() => addon.sendToServer(report))
      assert.equal(forwarded.length, 1, 'the report must still reach the socket')
    } finally {
      addon.dispose()
    }
  })

  test('a session that just received input stays quiet', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      const idle = Date.now() - addon._keepaliveInterval - 1000
      addon._lastDataTime = idle
      addon._lastInputTime = Date.now()
      addon._checkKeepalive()
      assert.deepEqual(sent, [], 'recent input must suppress the keepalive')
    } finally {
      addon.dispose()
    }
  })

  test('no keepalive frame while the socket is not open', async () => {
    const { addon, sent } = await makeKeepaliveAddon()
    try {
      addon._socket.readyState = 3 /* CLOSED */
      goIdle(addon)
      addon._checkKeepalive()
      assert.deepEqual(sent, [])
    } finally {
      addon.dispose()
    }
  })

  test('dispose stops the keepalive timer', async () => {
    const { addon } = await makeKeepaliveAddon()
    addon.setKeepalive(true)
    assert.ok(addon._keepaliveTimer)
    addon.dispose()
    assert.equal(addon._keepaliveTimer, null)
  })
})
