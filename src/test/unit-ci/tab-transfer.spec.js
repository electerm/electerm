const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createTabTransfers } = require('../../app/lib/tab-transfer')

const tab = { id: 'shell' }
const snapshot = { screen: 'output' }
const endpoint = { pid: tab.id, attachToken: 'private' }
const offer = { tab, snapshot, endpoint }

const write = (term, text) => new Promise(resolve => term.write(text, resolve))

async function moveScreen (t, setup, beforeMove) {
  const { Terminal } = require('@xterm/headless')
  const { Unicode11Addon } = require('@xterm/addon-unicode11')
  const { SerializeAddon } = require('@xterm/addon-serialize')
  const { serializeForMove, restoreMovedScreen } = await import('../../client/components/terminal/terminal-move.js')
  const options = { allowProposedApi: true, vtExtensions: { win32InputMode: true } }
  const source = new Terminal({ ...options, cols: 20, rows: 10 })
  const target = new Terminal(options)
  t.after(() => { source.dispose(); target.dispose() })
  for (const term of [source, target]) {
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
  }
  const addon = new SerializeAddon()
  source.loadAddon(addon)
  await write(source, setup)
  beforeMove?.(source)
  await restoreMovedScreen(target, structuredClone(serializeForMove(source, addon)))
  return target
}

test('a fully erased row before a wrapped continuation stays empty', async t => {
  const term = await moveScreen(t, 'x'.repeat(20) + 'b\x1b[1A\x1b[2K')
  const buffer = term.buffer.active
  assert.equal(buffer.getLine(0).translateToString(true), '')
  assert.equal(buffer.getLine(1).translateToString(true), 'b')
  assert.equal(buffer.getLine(1).isWrapped, true)
})

test('erasing the start of a wrapped continuation keeps the preceding row and prompt aligned', async t => {
  for (const suffix of ['', '\x1b[3Gabc']) {
    const setup = 'x'.repeat(21) + '\r\x1b[X' + suffix + '\r\n$ '
    const target = await moveScreen(t, setup)
    await write(target, 'echo test')
    const buffer = target.buffer.active
    assert.equal(buffer.getLine(0).translateToString(true), 'x'.repeat(20))
    assert.equal(buffer.getLine(1).translateToString(true), suffix ? '  abc' : '')
    assert.equal(buffer.getLine(1).getCell(0).getChars(), '')
    assert.equal(buffer.getLine(1).isWrapped, true)
    assert.equal(buffer.getLine(2).translateToString(true), '$ echo test')
  }
})

test('writing over a wide right margin with wrap disabled does not shift the prompt', async t => {
  const edge = 'a'.repeat(18) + '中'
  for (const prefix of ['', '\x1b[?1049h']) {
    let original
    const target = await moveScreen(t, prefix + '\x1b[?7l' + edge + 'X\r\n$ ', source => {
      original = source.buffer.active
    })
    assert.equal(original.getLine(0).getCell(19).getChars(), 'X')
    await write(target, 'echo test')
    const buffer = target.buffer.active
    assert.equal(buffer.getLine(0).translateToString(true), edge)
    assert.equal(buffer.getLine(1).translateToString(true), '$ echo test')
    assert.equal(buffer.getLine(2).translateToString(true), '')
    assert.equal(target.modes.wraparoundMode, false)
  }
})

test('erased rows keep their background in both buffers', async t => {
  const target = await moveScreen(t, '\x1b[45m\x1b[2JX\x1b[?1049h\x1b[42m\x1b[2JY')
  const last = () => target.buffer.active.getLine(target.rows - 1).getCell(0)
  assert.equal(last().getBgColor(), 2)
  await write(target, '\x1b[?1049l')
  assert.equal(last().getBgColor(), 5)
})

test('a moved full-screen program keeps its mouse and keyboard input modes', async t => {
  for (const mode of [1006, 1016]) {
    const target = await moveScreen(t, '\x1b[?1049h\x1b[?1002h\x1b[?' + mode + 'h\x1b[?9001h')
    assert.equal(target.buffer.active.type, 'alternate')
    assert.equal(target.modes.mouseTrackingMode, 'drag')
    assert.equal(target.modes.win32InputMode, true)
    let reply = ''
    target.onData(data => { reply += data })
    await write(target, '\x1b[?' + mode + '$p')
    assert.equal(reply, '\x1b[?' + mode + ';1$y')
  }
})

test('a scrolled view stays on the same lines after moving and receiving output', async t => {
  const lines = Array.from({ length: 48 }, (_, i) => 'line ' + i).join('\r\n')
  const target = await moveScreen(t, lines, source => source.scrollLines(-20))
  const view = target.buffer.active
  assert.equal(view.viewportY, 18)
  await write(target, '\r\nnext line')
  assert.equal(view.getLine(view.viewportY).translateToString(true), 'line 18')
})

test('repeats and combining marks use the preceding character from the original stream', async t => {
  for (const [before, after, text, col] of [
    ['\x1b[?2004hA', '\x1b[5b', 'AAAAAA', 6],
    ['\x1b[?2004hA', '\u0301', 'A\u0301', 1],
    ['a\x1b[0m', '\x1b[5b', 'a', 1]
  ]) {
    const target = await moveScreen(t, before)
    await write(target, after)
    assert.equal(target.buffer.active.getLine(0).translateToString(true), text)
    assert.equal(target.buffer.active.cursorX, col)
  }
})

test('a moved editor keeps its cursor style, blink and theme notifications', async t => {
  for (const [code, style, blink] of [[1, 'block', true], [4, 'underline', false], [6, 'bar', false]]) {
    const target = await moveScreen(t, '\x1b[?1049h\x1b[' + code + ' q\x1b[?2031h')
    const modes = target._core.coreService.decPrivateModes
    assert.equal(modes.cursorStyle, style)
    assert.equal(modes.cursorBlink, blink)
    assert.equal(modes.colorSchemeUpdates, true)
  }
})

test('the current rendition does not restyle the start of the alternate screen', async t => {
  const target = await moveScreen(t, '\x1b[?1049hABC\x1b[31;8msecret')
  await write(target, '!')
  const line = target.buffer.active.getLine(0)
  assert.ok(!line.getCell(0).isInvisible())
  assert.ok(line.getCell(0).isFgDefault())
  for (const col of [3, 9]) {
    assert.ok(line.getCell(col).isInvisible())
    assert.equal(line.getCell(col).getFgColor(), 1)
  }
})

test('bold and dim transitions survive a move in both buffers and on new output', async t => {
  const normal = '\x1b[2ma\x1b[22;1mb'
  const alternate = '\x1b[?1049h\x1b[H\x1b[1;2mc\x1b[22;2md'
  for (const setup of [normal, normal + alternate]) {
    const target = await moveScreen(t, setup)
    const intensity = () => {
      const line = target.buffer.active.getLine(0)
      return [0, 1, 2].map(col => {
        const cell = line.getCell(col)
        return [cell.getChars(), !!cell.isBold(), !!cell.isDim()]
      })
    }
    if (setup !== normal) {
      await write(target, 'X')
      assert.deepEqual(intensity(), [['c', true, true], ['d', false, true], ['X', false, true]])
      await write(target, '\x1b[?1049l')
    }
    await write(target, 'Z')
    assert.deepEqual(intensity(), [['a', false, true], ['b', true, false], ['Z', true, false]])
  }
})

test('selective erase keeps protected fields and the active DECSCA setting after a move', async t => {
  const protect = '\x1b[1"q'
  const plain = '\x1b[0"q'
  const fields = protect + 'LABEL' + plain + 'VALUE'
  const normal = await moveScreen(t, fields)
  await write(normal, '\x1b[?2J')
  assert.equal(normal.buffer.active.getLine(0).translateToString(true), 'LABEL')

  const target = await moveScreen(t, fields + protect + '\x1b[?1049h\x1b[H' + plain + 'one' + protect + 'ALT')
  await write(target, '!' + plain + 'x\x1b[?2K')
  assert.equal(target.buffer.active.getLine(0).translateToString(true), '   ALT!')
  await write(target, '\x1b[?1049l?\x1b[?2J')
  assert.equal(target.buffer.active.getLine(0).translateToString(true), 'LABEL     ?')
})

test('labeled OSC 8 links survive a move in both buffers and across the handoff', async t => {
  const link = '\x1b]8;id=docs;https://example.com/docs\x07'
  const end = '\x1b]8;;\x07'
  const target = await moveScreen(t, link + 'Docs' + end + ' normal\x1b[?1049h\x1b[H' + link + 'Read')
  const url = col => {
    const cell = target.buffer.active.getLine(0).getCell(col)
    return target._core._oscLinkService.getLinkData(cell.extended.urlId)?.uri
  }
  await write(target, ' more' + end + ' plain')
  assert.equal(url(0), 'https://example.com/docs')
  assert.equal(url(7), 'https://example.com/docs')
  assert.equal(url(11), undefined)
  assert.ok(!target.buffer.active.getLine(0).getCell(11).isUnderline())
  await write(target, '\x1b[?1049l')
  assert.equal(url(2), 'https://example.com/docs')
  assert.equal(url(6), undefined)
})

test('a moved terminal preserves the current and saved cursor across scroll margins and origin mode', async t => {
  for (const [setup, restore] of [
    ['\x1b[?1049h\x1b[2;8r\x1b[4;4Habc', ''],
    ['\x1b[?6h\x1b[4;4Habc', ''],
    ['\x1b[4;4Habc\x1b7\x1b[2;2H', '\x1b8'],
    ['\x1b[4;4Habc\x1b[?1049h\x1b[2;2H', '\x1b[?1049l']
  ]) {
    const target = await moveScreen(t, setup)
    await write(target, restore + 'z')
    assert.equal(target.buffer.active.getLine(3).translateToString(true), '   abcz')
  }
})

test('newline mode, line drawing, custom tabs and inactive scroll margins survive a move', async t => {
  for (const [before, after, row, expected] of [
    ['\x1b[20hTEST', '\nFOO', 1, 'FOO'],
    ['\x1b)0\x0eq', 'qqq', 0, '────'],
    ['\x1b[3g\x1b[3G\x1bH\r', '\tX', 0, '  X'],
    ['\x1b[4;8r\x1b[?1049htext', '\x1b[?1049l\x1b[8;1H\nZ', 7, 'Z']
  ]) {
    const target = await moveScreen(t, before)
    await write(target, after)
    assert.equal(target.buffer.active.getLine(row).translateToString(true), expected)
  }
})

function fixture (t, accepted = true) {
  const documents = new EventEmitter()
  documents.isAuthorized = id => ['source', 'target', 'other'].includes(id)
  const transfer = t.mock.fn(() => accepted)
  const moves = createTabTransfers(() => ({ transfer }))
  let ticket
  const result = moves.request(documents, 'source', 'target', id => { ticket = id })
  const send = (payload, owner = 'source') => moves.offerTab(documents, owner, ticket, payload)
  const claim = (owner = 'target', accept = true) => moves.claimTab(documents, owner, ticket, accept)
  t.after(() => assert.equal(documents.listenerCount('revoke'), 0))
  return { documents, moves, transfer, ticket, result, send, claim }
}

test('a tab offer hides the endpoint until the authorized destination claims it exactly once', async t => {
  const { documents, moves, transfer, ticket, result, send, claim } = fixture(t)
  for (const [from, to] of [['source', 'source'], ['locked', 'target'], ['source', 'locked']]) {
    assert.equal(moves.request(documents, from, to, assert.fail), false)
  }
  assert.equal(claim(), false)
  assert.equal(send(offer, 'other'), false)
  const confirmed = send(offer)
  assert.deepEqual(await result, { ticket, tab, snapshot })
  assert.equal(send(offer), false)
  assert.equal(claim('other'), false)
  assert.equal(transfer.mock.callCount(), 0)
  documents.emit('revoke', 'other')
  assert.deepEqual(claim(), endpoint)
  assert.equal(await confirmed, true)
  assert.equal(claim(), false)
  assert.equal(send(offer), false)
  assert.deepEqual(transfer.mock.calls.map(call => call.arguments), [['source', 'target', endpoint]])
})

test('a malformed offer cancels the request without transferring a different session', async t => {
  for (const payload of [null, { tab, snapshot }, { ...offer, tab: { id: 'other' } }, { ...offer, endpoint: { pid: tab.id } }]) {
    const { transfer, result, send, claim } = fixture(t)
    assert.equal(send(payload), false)
    assert.equal(await result, false)
    assert.equal(claim(), false)
    assert.equal(transfer.mock.callCount(), 0)
  }
})

test('a tab without a live snapshot reopens without passing an endpoint', async t => {
  const { send, claim, transfer } = fixture(t)
  const confirmed = send({ tab })
  assert.equal(claim(), true)
  assert.equal(await confirmed, true)
  assert.equal(transfer.mock.callCount(), 0)
})

test('revocation or a timeout cancels either stage and rejects a late claim', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const id of ['source', 'target', null]) {
    for (const offered of [false, true]) {
      const { documents, result, send, claim, transfer } = fixture(t)
      const waiting = offered ? send(offer) : result
      if (id) documents.emit('revoke', id)
      else t.mock.timers.tick(15000)
      assert.equal(await waiting, false)
      assert.equal(send(offer), false)
      assert.equal(claim(), false)
      assert.equal(transfer.mock.callCount(), 0)
    }
  }
})

test('only the source can wait for confirmation and the claim still expires', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const outcome of ['claim', 'timeout', 'revoke', 'cancel']) {
    const { documents, moves, ticket, result, send, claim } = fixture(t)
    const waiting = (value, id = 'source') => moves.setTabMoveConfirming(documents, id, ticket, value)
    assert.equal(waiting(true, 'target'), false)
    assert.equal(waiting(true), true)
    t.mock.timers.tick(60000)
    if (outcome === 'revoke' || outcome === 'cancel') {
      if (outcome === 'revoke') documents.emit('revoke', 'target')
      else assert.equal(send(null), false)
      assert.equal(await result, false)
      assert.equal(waiting(false), false)
      continue
    }
    assert.equal(waiting(false), true)
    const confirmed = send(offer)
    assert.equal((await result).ticket, ticket)
    assert.equal(waiting(true), false)
    if (outcome === 'timeout') t.mock.timers.tick(15000)
    assert.equal(claim(), outcome === 'claim' ? endpoint : false)
    assert.equal(await confirmed, outcome === 'claim')
  }
})

test('declining the tab or losing its session tells the source to resume', async t => {
  for (const accept of [false, true]) {
    const { send, claim, transfer } = fixture(t, false)
    const confirmed = send(offer)
    assert.equal(claim('target', accept), false)
    assert.equal(await confirmed, false)
    assert.equal(transfer.mock.callCount(), accept ? 1 : 0)
  }
})
