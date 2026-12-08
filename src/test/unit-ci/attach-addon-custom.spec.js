const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

global.window = global.window || { xtermAddons: {} }
global.window.xtermAddons = global.window.xtermAddons || {}
// A hidden document makes _enqueueWrite flush synchronously, so a test can
// hand output to the terminal and read the buffer straight back.
global.document = global.document || { hidden: true }

const loadModule = () => import('../../client/components/terminal/attach-addon-custom.js')

async function expectTerminal (t) {
  const { Terminal } = require('@xterm/headless')
  const { default: AttachAddon } = await loadModule()
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.js')
  const term = new Terminal({ allowProposedApi: true, cols: 10 })
  const sent = []
  const addon = new AttachAddon(term, { readyState: 1, send: data => sent.push(data) })
  const queue = new StartupQueue({ attachAddon: addon })
  term.parent = { startupQueue: queue, notifyOnData () {} }
  await addon._initBase()
  t.after(() => { queue.dispose(); addon.dispose(); term.dispose() })
  const parsed = () => new Promise(resolve => term.write('', resolve))
  return { queue, addon, sent, parsed }
}

test('Expect answers an immediately arriving, wrapped color prompt once after xterm parses it', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  const step = { prompt: 'Continue here?', response: 'yes' }
  const result = queue.runExpectSteps(step, addon, () => {
    addon.writeToTerminal('\x1b[3')
    addon.writeToTerminal('6mContinue ')
    addon.writeToTerminal('here?\x1b[0m ')
  }, 0)
  assert.deepEqual(sent, [])
  await parsed()
  assert.equal(await result, true)
  assert.deepEqual(sent, ['yes\r'])
})

test('Expect ignores a prompt which xterm clears before the output is parsed', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon, () => {
    addon.writeToTerminal('Ready?')
    addon.writeToTerminal('\x1b[2K')
  }, 0)
  await parsed()
  assert.deepEqual(sent, [])
  addon.sendToServer('x')
  assert.equal(await result, false)
  assert.deepEqual(sent, ['x'])
})

test('wrapped Expect prompts preserve printed spaces and omit wide-character padding', async t => {
  const { addon, parsed } = await expectTerminal(t)
  for (const prompt of ['123456789界?', '123456789 界?', '12345678 界?']) {
    addon.writeToTerminal('\r\n' + prompt)
    await parsed()
    assert.equal(addon.matchesExpectPrompt(prompt, prompt.length), true, prompt)
  }
})

test('consecutive identical Expect steps require the prompt to be printed again', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  const step = { type: 'expect', prompt: 'Ready?', response: 'yes' }
  queue.queue.push({ ...step, response: 'again' })
  const result = queue.runExpectSteps(step, addon, () => addon.writeToTerminal('Ready?'), 0)
  await parsed()
  addon.writeToTerminal('\x1b[0m')
  await parsed()
  assert.deepEqual(sent, ['yes\r'])
  addon.writeToTerminal('\r\nReady?')
  assert.equal(await result, true)
  assert.deepEqual(sent, ['yes\r', 'again\r'])
})

test('Expect recognizes a prompt redrawn over progress on the same terminal line', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  const step = { prompt: 'Ready?', response: 'yes' }
  const result = queue.runExpectSteps(step, addon, () => {
    addon.writeToTerminal('Progress\x1b[2K\x1b[1G')
    addon.writeToTerminal('Ready?')
  }, 0)
  assert.equal(await result, true)
  assert.deepEqual(sent, ['yes\r'])
})

test('Expect recognizes a corrected terminal character and a formatted prompt followed by a bell', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  const step = { prompt: 'Ready?', response: 'yes' }
  for (const output of ['Ready.\x1b[D?', '\r\n\x1b[36mReady?\x1b[0m\x07']) {
    const result = queue.runExpectSteps(step, addon, () => addon.writeToTerminal(output), 0)
    assert.equal(await result, true)
  }
  assert.deepEqual(sent, ['yes\r', 'yes\r'])
})

test('an already displayed prompt and a later terminal title update do not satisfy a new Expect', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  addon.writeToTerminal('Ready?\x1b]0;')
  await parsed()
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon, null, 0)
  addon.writeToTerminal('Ready?')
  await parsed()
  addon.writeToTerminal('\x07\x1b[0m')
  await parsed()
  assert.deepEqual(sent, [])
  queue.cancelExpect(addon)
  assert.equal(await result, false)
})

test('cursor movement back to a prior prompt does not answer it', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  addon.writeToTerminal('Ready?\r\n')
  await parsed()
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon, null, 0)
  addon.writeToTerminal('new row\x1b[1;7H')
  await parsed()
  assert.deepEqual(sent, [])
  queue.cancelExpect(addon)
  assert.equal(await result, false)
})

test('saving the cursor after a fresh prompt preserves the match', async t => {
  const { queue, addon, sent } = await expectTerminal(t)
  for (const save of ['\x1b7', '\x1b[s', '\x1b[?1048h']) {
    const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon,
      () => addon.writeToTerminal('\r\nReady?' + save), 0)
    assert.equal(await result, true)
  }
  assert.deepEqual(sent, ['yes\r', 'yes\r', 'yes\r'])
})

test('Expect needs fresh primary-screen text after a split alternate-buffer restore', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  const step = { prompt: 'Ready?', response: 'yes' }
  for (const [csi, mode] of [['\x1b[', '47'], ['\x1b[', '1047'], ['\x1b[', '25;1049'], ['\u009b', '1049']]) {
    const enter = csi + '?' + mode + 'h'
    const leave = csi + '?' + mode + 'l'
    addon.writeToTerminal('\r\nReady?' + enter)
    await parsed()
    const result = queue.runExpectSteps(step, addon, null, 0)
    const count = sent.length
    addon.writeToTerminal('\rReady?' + leave.slice(0, -1))
    await parsed()
    addon.writeToTerminal('l')
    await parsed()
    assert.equal(addon.isExpectPromptDisplayed('Ready?'), true)
    assert.equal(sent.length, count)
    addon.writeToTerminal(enter + 'work' + leave + '\r\nReady?')
    assert.equal(await result, true)
    assert.equal(sent.length, count + 1)
  }
})

test('a delayed response waits for an in-flight formatting update to finish', async t => {
  const { queue, addon, sent, parsed } = await expectTerminal(t)
  const result = queue.runExpectSteps({ prompt: 'Ready?', response: 'yes' }, addon, null, 10000)
  const { schedule } = queue.expect
  let sendWhenDue
  queue.expect.schedule = callback => {
    if (callback) sendWhenDue = callback
    else schedule()
  }
  addon.writeToTerminal('Ready?')
  await parsed()
  addon.writeToTerminal('\x1b[0m')
  queue.expect.respondAfter = 0
  sendWhenDue()
  assert.deepEqual(sent, [])
  assert.equal(await result, true)
  assert.deepEqual(sent, ['yes\r'])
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
})

const makeAddon = async () => {
  const { default: AttachAddonCustom } = await loadModule()
  const written = []
  const addon = new AttachAddonCustom({ write: (s) => written.push(s) }, {})
  addon._sendData = () => {}
  return { addon, written }
}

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
      // Mouse report in the default (X10) encoding, which xterm delivers
      // through terminal.onBinary as a Uint8Array.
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
