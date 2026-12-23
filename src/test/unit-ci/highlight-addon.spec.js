const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const loadAddon = () => import('../../client/components/terminal/highlight-addon.js')

const RED = '\u001b[31m'
const GREEN = '\u001b[32m'
const RESET = '\u001b[39m'

function fakeTerminal () {
  const written = []
  return {
    written,
    displayRaw: false,
    write (data) { written.push(data) }
  }
}

describe('keyword highlight addon', () => {
  test('forwards the post-parse callback on every write path', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const pending = []
    const term = { write: (data, callback) => pending.push(callback) }
    let disabled = false
    const addon = new KeywordHighlighterAddon([{ keyword: 'down' }], () => disabled)
    addon.activate(term)
    const afterParse = t.mock.fn()
    term.write('down', afterParse)
    disabled = true
    term.write('plain', afterParse)
    term.displayRaw = true
    term.write('raw', afterParse)
    term.write('\x1bPdata\x1b\\', afterParse)
    term.write(Uint8Array.of(65), afterParse)
    assert.equal(pending.length, 5)
    for (const done of pending) done()
    assert.equal(afterParse.mock.callCount(), 5)
  })

  test('highlights writes larger than the per-line limit line by line', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: '\\bdown\\b', color: 'red' }])
    const term = fakeTerminal()
    addon.activate(term)

    // a coalesced `show running-config`-sized write: many short lines, > 4096 chars
    const lines = Array.from({ length: 400 }, (_, i) => `interface Gi1/0/${i} status down`)
    const chunk = lines.join('\r\n')
    assert.ok(chunk.length > addon.maxHighlightLength)
    term.write(chunk)

    const out = term.written.join('')
    assert.equal(out.split(`${RED}down${RESET}`).length - 1, 400)
  })

  test('unpaced terminals forward output during resize even with a pending write', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const term = fakeTerminal()
    const resize = term.resize = t.mock.fn()
    const addon = new KeywordHighlighterAddon([])
    addon.activate(term)
    const chunk = 'x'.repeat(65536)
    term.write(chunk)
    term.resize(81, 24)
    term.write('tail')
    assert.equal(resize.mock.callCount(), 1)
    assert.deepEqual(term.written, [chunk, 'tail'])
    addon.dispose()
    assert.equal(term.resize, resize)
  })

  test('splits large formatted writes without splitting Unicode or firing the callback early', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const chunks = []
    const term = { write: (data, done) => chunks.push({ data, done }) }
    const addon = new KeywordHighlighterAddon([], undefined, true)
    addon.activate(term)
    const text = 'a'.repeat(8191) + '😀' + '\r\n'.repeat(20000)
    const afterParse = t.mock.fn()
    term.write(text, afterParse)
    assert.ok(chunks.length > 1)
    assert.equal(chunks.map(c => c.data).join(''), text)
    assert.ok(chunks.every(c => c.data.length <= 8192 && c.data.isWellFormed()))
    assert.ok(chunks.slice(0, -1).every(c => !c.done))
    chunks.at(-1).done()
    assert.equal(afterParse.mock.callCount(), 1)
  })

  test('paced writes skip long ANSI lines but track their unfinished controls', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'down' }], undefined, true)
    const term = fakeTerminal()
    addon.activate(term)
    const line = 'down\x1b[32m'.repeat(7000)
    term.write('down\n' + line + '\x1b]0;')
    term.write('down\x07down')
    assert.equal(term.written.join(''), RED + 'down' + RESET + '\n' + line + '\x1b]0;down\x07' + RED + 'down' + GREEN)
  })

  test('protects control payloads across every possible drain boundary and resumes highlighting', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'server|31|m' }], undefined, true)
    const term = fakeTerminal()
    addon.activate(term)
    for (const control of ['\x1b]0;server\x07', '\x1b]0;server\x1b\\', '\x1bPqserver\x1b\\', '\x1b[31m']) {
      for (let i = 1; i < control.length; i++) {
        term.written.length = 0
        term.write(control.slice(0, i))
        term.write(control.slice(i))
        term.write('server')
        const color = control === RED ? RED : RESET
        assert.deepEqual(term.written, [control.slice(0, i), control.slice(i), RED + 'server' + color])
      }
    }
  })

  test('a resize between parser slices does not replay completed lines', async t => {
    const { Terminal } = require('@xterm/xterm')
    const { KeywordHighlighterAddon } = await loadAddon()
    const term = new Terminal({ scrollback: 10000 })
    t.after(() => term.dispose())
    term.loadAddon(new KeywordHighlighterAddon([], undefined, true))
    // Force xterm's time budget to expire after the first slice on any CPU.
    let now = 0
    t.mock.method(performance, 'now', () => { now += 20; return now })
    const firstSlice = new Promise(resolve => {
      const listener = term.onWriteParsed(() => {
        listener.dispose()
        resolve()
      })
    })
    const parsed = t.mock.fn()
    term.write('ab\r\n'.repeat(5000), parsed)
    await firstSlice
    assert.equal(parsed.mock.callCount(), 0)
    const resized = new Promise(resolve => term.onResize(resolve))
    term.resize(81, 24)
    await resized
    assert.equal(parsed.mock.callCount(), 1)
    assert.equal(term.buffer.active.baseY + term.buffer.active.cursorY, 5000)
  })

  test('resizing around an async image leaves later writes and acknowledgements ordered', async t => {
    const { Terminal } = require('@xterm/xterm')
    const { KeywordHighlighterAddon } = await loadAddon()
    const term = new Terminal({ allowProposedApi: true })
    t.after(() => term.dispose())
    term.loadAddon(new KeywordHighlighterAddon([], undefined, true))
    const events = []
    term.parser.registerOscHandler(1337, async () => true)
    term.onResize(({ cols }) => events.push(cols))
    term.write('\x1b]1337;img\x07' + 'a'.repeat(12000), () => events.push('image'))
    term.resize(81, 24)
    term.resize(82, 24)
    term.write('tail', () => events.push('tail'))
    await new Promise(resolve => term.write(new Uint8Array(0), resolve))
    assert.deepEqual(events, ['image', 82, 'tail'])
  })

  test('leaves a single over-long line unhighlighted but still highlights its neighbours', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'up', color: 'green' }])
    const longLine = 'up ' + 'x'.repeat(addon.maxHighlightLength + 10)
    const out = addon.highlightChunk(`link up\n${longLine}\nlink up`)
    const [first, middle, last] = out.split('\n')

    assert.equal(first, `link ${GREEN}up${RESET}`)
    assert.equal(middle, longLine)
    assert.equal(last, `link ${GREEN}up${RESET}`)
  })

  test('skips writes over the chunk cap entirely', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'down', color: 'red' }])
    const flood = 'down\n'.repeat(Math.ceil(addon.maxHighlightChunkLength / 5) + 1)
    assert.equal(addon.highlightChunk(flood), flood)
  })

  test('small writes behave as before', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'down', color: 'red' }])
    assert.equal(addon.highlightChunk('link down'), `link ${RED}down${RESET}`)
  })

  test('keeps the colors of the program around a keyword', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const cases = [
      ['\x1b[1;33mwarn: error here', '33'],
      ['\x1b[44merror here', '39'],
      ['\x1b[38;5;208;48;5;31merror here', '38;5;208'],
      ['\x1b[38;2;30;0;97merror here', '38;2;30;0;97'],
      ['\x1b[38:5:208merror here', '38:5:208'],
      ['\x1b[33m\x1b[merror here', '39'],
      ['\x1b[33m\x1b7\x1b[0m\x1b8error here', '33']
    ]
    for (const flowControlled of [false, true]) {
      for (const [input, color] of cases) {
        const addon = new KeywordHighlighterAddon([{ keyword: 'error' }], undefined, flowControlled)
        assert.equal(
          addon.highlightChunk(input),
          input.replace('error', `${RED}error\x1b[${color}m`)
        )
      }
    }
  })

  test('remembers the color between writes, also when it is not highlighting', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    for (const flowControlled of [false, true]) {
      let disabled = false
      const addon = new KeywordHighlighterAddon([{ keyword: 'error' }], () => disabled, flowControlled)
      const term = fakeTerminal()
      term.resize = () => {}
      addon.activate(term)
      const last = data => {
        term.write(data)
        return term.written.at(-1)
      }
      // a sequence cut in two
      last('\x1b[3')
      assert.equal(last('3merror'), `3m${RED}error\x1b[33m`)
      disabled = true
      last('\x1b[32m')
      disabled = false
      assert.equal(last('error'), `${RED}error${GREEN}`)
      last('\x1b[35m' + 'x'.repeat(addon.maxHighlightLength))
      assert.equal(last('error'), `${RED}error\x1b[35m`)
    }
  })

  test('only the keyword itself looks different on screen', async t => {
    const { Terminal } = require('@xterm/headless')
    const { KeywordHighlighterAddon } = await loadAddon()
    const render = async (keywords, line) => {
      const term = new Terminal({ allowProposedApi: true })
      t.after(() => term.dispose())
      term.loadAddon(new KeywordHighlighterAddon(keywords))
      await new Promise(resolve => term.write(line, resolve))
      const row = term.buffer.active.getLine(0)
      return Array.from({ length: 24 }, (_, x) => {
        const cell = row.getCell(x)
        return [cell.getChars(), cell.getFgColor(), cell.getBgColor(), cell.isBold(), cell.isInverse()]
      })
    }
    const line = '\x1b[1;7;33;44mwarn: error in line 3   \x1b[0m'
    const plain = await render([], line)
    const colored = await render([{ keyword: 'error', color: 'red' }], line)
    const expected = plain.map((cell, x) => x >= 6 && x < 11 ? cell.with(1, 1) : cell)
    assert.deepEqual(colored, expected)
  })
})
