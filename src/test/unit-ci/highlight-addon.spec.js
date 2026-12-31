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
  test('a move retains the program colors and a trailing match but uses the new window rules', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const { Terminal } = require('@xterm/headless')
    const { SerializeAddon } = require('@xterm/addon-serialize')
    const { serializeForMove, restoreMovedScreen } = await import('../../client/components/terminal/terminal-move.js')
    const write = (term, data) => new Promise(resolve => term.write(data, resolve))
    for (const flow of [false, true]) {
      const source = new Terminal({ allowProposedApi: true })
      const target = new Terminal({ allowProposedApi: true })
      t.after(() => { source.dispose(); target.dispose() })
      const serializer = new SerializeAddon()
      const addon = new KeywordHighlighterAddon([{ keyword: 'error' }], undefined, flow)
      source.loadAddon(serializer)
      source.loadAddon(addon)
      await write(source, GREEN + '\x1b[?1049h\x1b[33merror')
      await write(source, new Uint8Array())
      await restoreMovedScreen(target, structuredClone(serializeForMove(source, serializer)))
      const state = structuredClone(addon.getMoveState())
      target.loadAddon(new KeywordHighlighterAddon([{ keyword: 'OK', color: 'blue' }], undefined, flow, state))
      await write(target, '\x1b[5bOK!')
      const line = () => target.buffer.active.getLine(0)
      assert.equal(line().translateToString(true), 'errorrrrrrOK!')
      assert.equal(line().getCell(5).getFgColor(), 3)
      assert.equal(line().getCell(10).getFgColor(), 4)
      assert.equal(line().getCell(12).getFgColor(), 3)
      await write(target, '\x1b[?1049lOK!')
      assert.equal(line().getCell(2).getFgColor(), 2)
    }
  })

  test('applies Networking, edits and removal to an open writer without reattaching', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const { keywordPresets } = await import('../../client/common/keyword-presets.js')
    const { keywords } = keywordPresets.find(preset => preset.name === 'Networking')
    const line = 'connected 192.168.1.166 link up 0 errors'
    const cyan = '\x1b[36m'
    t.mock.method(performance, 'now', () => 0)
    for (const flow of [false, true]) {
      const term = fakeTerminal()
      const addon = new KeywordHighlighterAddon([], undefined, flow)
      addon.activate(term)
      const { write, resize } = term
      const compile = t.mock.method(addon, 'compilePatterns')
      write(line)
      assert.equal(term.written.at(-1), line)
      addon.setKeywords(keywords)
      write(line)
      assert.equal(term.written.at(-1), GREEN + 'connected' + RESET + ' ' +
        cyan + '192.168.1.166' + RESET + ' ' + GREEN + 'link up' + RESET + ' 0 ' + RED + 'errors' + RESET)
      addon.setKeywords(keywords.map(rule => ({ ...rule })))
      write(line)
      assert.equal(compile.mock.callCount(), 1)
      addon.setKeywords([{ keyword: 'errors', color: 'green' }])
      write('errors')
      assert.equal(term.written.at(-1), GREEN + 'errors' + RESET)
      addon.setKeywords([])
      write(line)
      assert.equal(term.written.at(-1), line)
      assert.equal(term.write, write)
      assert.equal(term.resize, resize)
    }
  })

  test('tracks colors and split payloads while the keyword list is empty', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    for (const flow of [false, true]) {
      const term = fakeTerminal()
      const rules = [{ keyword: 'error|32' }]
      const addon = new KeywordHighlighterAddon([], undefined, flow)
      addon.activate(term)
      term.write(GREEN + '\x1b]0;')
      addon.setKeywords(rules)
      term.write('error\x07error')
      assert.equal(term.written.at(-1), 'error\x07' + RED + 'error' + GREEN)
      term.write('\x1b[')
      addon.setKeywords([])
      term.write('0merror')
      addon.setKeywords(rules)
      term.write('error')
      assert.equal(term.written.at(-1), RED + 'error' + RESET)
    }
  })

  test('skips the full control scan for inactive colored logs and keeps the last foreground', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([])
    const scan = t.mock.method(addon, 'trackControl')
    const log = ('\x1b[?25l' + RED + 'error' + RESET + '\x1b[K\r\n').repeat(20000) +
      GREEN + '\x1b[44m\x1b[K\x1b[?25h'
    assert.equal(addon.highlightChunk(log), log)
    assert.equal(scan.mock.callCount(), 0)
    assert.equal(addon.highlightChunk('\x1b[1;'), '\x1b[1;')
    const split = '34m' + log + '\x1b[?2004l' + log + '\x1b[3'
    assert.equal(addon.highlightChunk(split), split)
    assert.equal(addon.highlightChunk('2m'), '2m')
    assert.equal(scan.mock.callCount(), 3)
    const rules = [{ keyword: 'error' }]
    addon.setKeywords(rules)
    assert.equal(addon.highlightChunk('error'), RED + 'error' + GREEN)
    addon.setKeywords([])
    addon.highlightChunk('\x1b[33mtext\x1b[44m')
    addon.highlightChunk('\x1b[1m\x1b[44m')
    addon.setKeywords(rules)
    assert.equal(addon.highlightChunk('error'), RED + 'error\x1b[33m')
  })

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

  test('highlights writes larger than the per-line limit line by line', async t => {
    t.mock.method(performance, 'now', () => 0)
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
      ['\x1b[38;2;125;123;145;48;2;220;230;240merror here', '38;2;125;123;145'],
      ['\x1b[38:2::125:123:145;48:2::220:230:240merror here', '38:2::125:123:145'],
      ['\x1b[38;2;125;123;145;48;2;220;230;240;32merror here', '32'],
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

  test('tracks cursor and screen colors across split controls in both write modes', async t => {
    const { Terminal } = require('@xterm/headless')
    const { KeywordHighlighterAddon } = await loadAddon()
    const cases = [
      ['\x1b[?1049h\x1b[32m\x1b7\x1b[?1049l', RESET],
      ['\x1b[32m\x1b[?1048h\x1b[0m\x1b[?1048l', GREEN],
      ['\x1b[s\x1b[32m\x1b[u', RESET],
      ['\x1b[32m\x1b7\x1b[!p\x1b8', RESET],
      ['\x1b[32m\x9b0m', RESET],
      ['\x1b[3\x9b32m', GREEN],
      ['\x1b]0;title\x9b32m', GREEN],
      ['\x1b[32m\x1b[1:0s\x1b[34m\x1b[1:0u', GREEN],
      ['\x1b[32m\x1b[?' + '0;'.repeat(32) + '1048h\x1b[0m\x1b[?1048l', RESET],
      ['\x1b[32m\x1b[0!p', RESET],
      ['\x1b[3\x002m', GREEN],
      ['\x1b[\ufeff32m', GREEN],
      ['\x1b\x00[3\x7f2m', GREEN],
      ['\x1b[48;5:208;32m', GREEN],
      ['\x1b[38;2:0:10:20:30m', '\x1b[38;2:0:10:20:30m'],
      ['\x1b[48;05;32m', RESET],
      ['\x1b[32m\x1b[38m', GREEN],
      ['\x1b[32m\x1b[48;1;0;2;3;35m', GREEN],
      ['\x1b[32m\x1b[48;0;0;2;3;35;33m', GREEN],
      ['\x1b[38;02;45;33;12m', '\x1b[38;02;45;33;12m']
    ]
    for (const flow of [false, true]) {
      for (const [control, restore] of cases) {
        const addon = new KeywordHighlighterAddon([{ keyword: 'error|\\d+|m' }], undefined, flow)
        const chunks = Array.from(control, c => addon.highlightChunk(c))
        assert.equal(chunks.join(''), control)
        assert.equal(addon.highlightChunk('error tail'), RED + 'error' + restore + ' tail')
      }

      const render = async keywords => {
        const term = new Terminal({ allowProposedApi: true })
        t.after(() => term.dispose())
        term.loadAddon(new KeywordHighlighterAddon(keywords, undefined, flow))
        const input = '\x1b[?1049h\x1b[32m\x1b[?1049lerror tail\x1b[38:5:208m!error done'
        await new Promise(resolve => term.write(input, resolve))
        const row = term.buffer.active.getLine(0)
        return Array.from({ length: 21 }, (_, i) => row.getCell(i).getFgColor())
      }
      const expected = await render([])
      expected.fill(1, 0, 5).fill(1, 11, 16)
      assert.deepEqual(await render([{ keyword: 'error|208' }]), expected)
    }
  })

  test('preserves xterm repeat counts after a keyword, including split REP', async t => {
    const { Terminal } = require('@xterm/headless')
    const { KeywordHighlighterAddon } = await loadAddon()
    for (const flow of [false, true]) {
      const term = new Terminal({ allowProposedApi: true })
      t.after(() => term.dispose())
      let disabled = false
      term.loadAddon(new KeywordHighlighterAddon([{ keyword: '^error' }], () => disabled, flow))
      const write = data => new Promise(resolve => term.write(data, resolve))
      await write('\x1b[38:5:208merror')
      await write('\x1b[5')
      disabled = true
      await write('b!\r\n')
      disabled = false
      await write('error\x1b[b\x1b[2b!')
      const row = term.buffer.active.getLine(0)
      assert.equal(row.translateToString(true), 'errorrrrrr!')
      assert.equal(row.getCell(4).getFgColor(), 1)
      assert.equal(row.getCell(5).getFgColor(), 208)
      assert.equal(term.buffer.active.getLine(1).translateToString(true), 'errorr!')
      await write('\r\n')
      await write('error')
      await write(Uint8Array.of(65))
      await write('\x1b[2b!\r\n')
      await write('error')
      await write(new Uint8Array(0))
      await write('\ufeff\x1b[2b!')
      assert.equal(term.buffer.active.getLine(2).translateToString(true), 'errorAAA!')
      assert.equal(term.buffer.active.getLine(3).translateToString(true), 'errorrr!')
    }
  })

  test('preserves joined accents and repeats the last terminal cell', async t => {
    const { Terminal } = require('@xterm/headless')
    const { KeywordHighlighterAddon } = await loadAddon()
    const render = async keywords => {
      const term = new Terminal({ allowProposedApi: true })
      t.after(() => term.dispose())
      term.loadAddon(new KeywordHighlighterAddon(keywords))
      const input = 'e\u0301!\rX\r\ne\u0301\x1b[2b!\r\nका\x1b[b!\r\nerror\ufeff\x1b[2b!\r\nerror\u00ad\x1b[2b!'
      await new Promise(resolve => term.write(input, resolve))
      return Array.from({ length: 5 }, (_, y) => term.buffer.active.getLine(y).translateToString(true))
    }
    assert.deepEqual(await render([{ keyword: 'error|का|e' }]), await render([]))
  })

  test('never inserts SGR inside a surrogate pair', async () => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: '.' }])
    const expected = RED + 'a' + RESET + '😀' + RED + 'b' + RESET
    assert.equal(addon.highlightChunk('a😀b'), expected)
    assert.equal(addon.highlightChunk('a\ud83d') + addon.highlightChunk('\ude00b'), expected)
    const emoji = new KeywordHighlighterAddon([{ keyword: '😀' }])
    assert.equal(emoji.highlightChunk('😀'), RED + '😀' + RESET)
  })

  test('a busy write stops matching but forwards all data and tracks the final color', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'error' }])
    let time = 0
    t.mock.method(performance, 'now', () => time++)
    const input = 'error\n'.repeat(1500) + GREEN
    const out = addon.highlightChunk(input)
    assert.ok(out.startsWith(RED + 'error' + RESET))
    assert.ok(out.endsWith('error\n' + GREEN))
    assert.equal(out.replaceAll(RED + 'error' + RESET, 'error'), input)
    assert.equal(addon.highlightChunk('error'), RED + 'error' + GREEN)
  })

  test('switches to one control scan when a burst contains no printable text', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const input = '\x1b[K\n'.repeat(65000) + GREEN + '\n'
    for (const flow of [false, true]) {
      const addon = new KeywordHighlighterAddon([{ keyword: 'error' }], undefined, flow)
      const scan = t.mock.method(addon, 'highlightStream')
      const clock = t.mock.method(performance, 'now', () => scan.mock.callCount() * 10)
      assert.equal(addon.highlightChunk(input), input)
      assert.equal(scan.mock.callCount(), 2)
      assert.equal(scan.mock.calls[1].arguments[1], false)
      clock.mock.restore()
      assert.equal(addon.highlightChunk('error'), RED + 'error' + GREEN)
    }
  })

  test('checks the budget between expensive misses even with a single rule', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    const addon = new KeywordHighlighterAddon([{ keyword: 'end' }])
    const exec = t.mock.method(addon.compiledPatterns[0].regex, 'exec')
    t.mock.method(performance, 'now', () => exec.mock.callCount() * 20)
    const text = ('x'.repeat(4096) + '\n').repeat(30)
    assert.equal(addon.highlightChunk(text), text)
    assert.equal(exec.mock.callCount(), 1)
  })

  test('bounds dense matches and split control storage even with a coarse clock', async t => {
    const { KeywordHighlighterAddon } = await loadAddon()
    t.mock.method(performance, 'now', () => 0)
    const addon = new KeywordHighlighterAddon([{ keyword: '.' }])
    const text = '0'.repeat(4096)
    assert.equal(addon.highlightChunk(text), text)
    addon.highlightChunk(GREEN)
    assert.equal(addon.highlightChunk('\x1b[' + text), '\x1b[' + text)
    assert.ok(addon.controlPrefix.length < 4096)
    assert.equal(addon.highlightChunk('m!'), 'm' + RED + '!' + RESET)
    addon.highlightChunk(GREEN + '\x1b[' + ';'.repeat(769))
    assert.equal(addon.highlightChunk('32m!'), '32m' + RED + '!' + RESET)

    const padded = '\x1b[38;5;' + '0'.repeat(700) + '18m'
    assert.equal(addon.highlightChunk(padded + '!'), padded + RED + '!\x1b[38;5;18m')
    const dense = 'x'.repeat(2000)
    assert.equal(addon.highlightChunk(dense), dense)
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
