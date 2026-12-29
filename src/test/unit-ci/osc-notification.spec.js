const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { Terminal } = require('@xterm/headless')

const load = () => import('../../client/common/osc-notification.js')

// Runs the real xterm parser and records bells and messages in order.
async function run (...chunks) {
  const { listenOscNotifications } = await load()
  const term = new Terminal({ allowProposedApi: true })
  const events = []
  term.onBell(() => events.push('BEL'))
  listenOscNotifications(term, message => events.push(message))
  for (const chunk of chunks) {
    await new Promise(resolve => term.write(chunk, resolve))
  }
  const screen = term.buffer.active.getLine(0).translateToString(true)
  term.dispose()
  return { events, screen }
}

describe('OSC 9 and OSC 777 notifications', () => {
  test('both sequences work with both terminators and print nothing', async () => {
    for (const end of ['\x07', '\x1b\\']) {
      const { events, screen } = await run(
        `a\x1b]9;Build finished${end}b\x1b]777;notify;Deploy;Waiting for approval${end}c`
      )
      assert.deepEqual(events, ['Build finished', 'Deploy: Waiting for approval'])
      assert.equal(screen, 'abc')
    }
  })

  test('a sequence split across writes is one message', async () => {
    const { events } = await run('\x1b]9;Build', ' finished\x1b', '\\')
    assert.deepEqual(events, ['Build finished'])
  })

  test('only a separate BEL counts as a bell, in the order it was sent', async () => {
    const { events } = await run('\x07\x1b]9;first\x07\x1b]9;second\x1b\\\x07')
    assert.deepEqual(events, ['BEL', 'first', 'second', 'BEL'])
  })

  test('other OSC 9 subcommands are not messages', async () => {
    const { events } = await run(
      ...['4;1;50', '4;0', '4', '9;"C:\\Users"', '9;/home/user', '12', '2;text', '1;100', '11;comment']
        .map(data => `\x1b]9;${data}\x07`)
    )
    assert.deepEqual(events, [])
  })

  test('a message may start with a number or contain semicolons', async () => {
    const { parseOsc9, parseOsc777 } = await load()
    assert.equal(parseOsc9('4 tests failed; see log'), '4 tests failed; see log')
    assert.equal(parseOsc777('notify;Deploy;a;b'), 'Deploy: a;b')
  })

  test('a large OSC 777 body keeps its semicolons and only the visible prefix', async () => {
    const { parseOsc777 } = await load()
    const data = 'a;'.repeat(1024 * 1024)
    assert.equal(parseOsc777('preexec;' + data), '')
    assert.equal(parseOsc777('notify;Build;' + data), 'Build: ' + 'a;'.repeat(96) + '…')
    assert.equal(parseOsc777('notify;' + ' '.repeat(4096) + ';Ready'), 'Ready')
  })

  test('invisible fields neither ring the bell nor obscure the following message', async () => {
    const { events } = await run(
      '\x1b]9;\u200c\x07\x1b]777;notify;\u200d; \ufe0f\x07',
      '\x1b]777;notify;\u200c;Build finished\x07',
      '\x1b]777;notify;Deploy;\u200d\x07'
    )
    assert.deepEqual(events, ['Build finished', 'Deploy'])
  })

  test('Braille blanks alone are silent but spacing within Braille text is preserved', async () => {
    const { events } = await run(
      '\x1b]9;\u2800\x07\x1b]777;notify;\u2800; \u2800\u200c\x07',
      '\x1b]9;Build finished\x07\x1b]777;notify;\u2800;⠁\u2800⠃\x07'
    )
    assert.deepEqual(events, ['Build finished', '⠁\u2800⠃'])
  })

  test('OSC 777 needs notify and some text', async () => {
    const { parseOsc777 } = await load()
    assert.equal(parseOsc777('notify;Title'), 'Title')
    assert.equal(parseOsc777('notify;;Body'), 'Body')
    for (const data of ['', 'notify', 'notify;', 'notify; ;\t', 'precmd', 'preexec;ls', 'Notify;a;b']) {
      assert.equal(parseOsc777(data), '', data)
    }
  })

  test('messages become one line without control or hidden characters', async () => {
    const { cleanOscMessage } = await load()
    assert.equal(cleanOscMessage(' a\r\nb\tc\u0000d\u009be\u2028f\u007f '), 'a b c d e f')
    assert.equal(cleanOscMessage('a\u202eb\u2066c\u200bd\ufeffe\ud800f'), 'abcdef')
    assert.equal(cleanOscMessage('\u202e\u200b\n'), '')
    // Joiners that emoji and Persian need stay, and so does markup: escaping
    // it is up to the code that shows the message.
    for (const text of ['👩‍💻 done', 'می‌خواهم', '构建完成', '<b>1 & 2</b>']) {
      assert.equal(cleanOscMessage(text), text)
    }
  })

  test('long messages are cut without splitting an emoji', async () => {
    const { cleanOscMessage, maxOscMessageLength: max } = await load()
    assert.equal(cleanOscMessage('a'.repeat(max)), 'a'.repeat(max))
    assert.equal(cleanOscMessage('a'.repeat(max + 1)), 'a'.repeat(max - 1) + '…')
    assert.equal(cleanOscMessage('😀'.repeat(max * 20)), '😀'.repeat(max - 1) + '…')
    assert.equal(Array.from(cleanOscMessage('a' + '😀'.repeat(max * 20))).length, max)
  })

  test('the ellipsis never splits a grapheme at the combined message limit', async () => {
    const { cleanOscMessage, parseOsc777 } = await load()
    for (const cluster of ['👩‍💻', '🇵🇹', 'e\u0301', '👍🏽']) {
      const prefix = 'a'.repeat(198)
      assert.equal(cleanOscMessage(prefix + cluster + '!'), prefix + '…')
      const body = 'a'.repeat(191)
      assert.equal(parseOsc777('notify;Build;' + body + cluster + '!'), 'Build: ' + body + '…')
    }
    const exact = 'a'.repeat(196) + '👩‍💻'
    assert.equal(cleanOscMessage(exact + '!!'), exact + '…')
  })

  test('the raw field limit drops incomplete graphemes before whitespace collapses', async () => {
    const { parseOsc9, parseOsc777 } = await load()
    for (const cluster of ['👩‍💻', '🇵🇹', 'e\u0301', '👍🏽']) {
      for (let cut = 1; cut < cluster.length; cut++) {
        const field = ' '.repeat(2000 - cut) + cluster
        assert.equal(parseOsc9(field), '')
        assert.equal(parseOsc777('notify;Build;' + field), 'Build')
        assert.equal(parseOsc777('notify;' + field + ';Ready'), 'Ready')
      }
      const complete = ' '.repeat(2000 - cluster.length) + cluster
      assert.equal(parseOsc9(complete + 'more'), cluster)
    }
  })

  test('the length limit covers the OSC 777 title and body together', async () => {
    const { parseOsc777, maxOscMessageLength: max } = await load()
    assert.equal(parseOsc777('notify;Deploy;' + 'b'.repeat(max)), 'Deploy: ' + 'b'.repeat(max - 9) + '…')
    assert.equal(parseOsc777(`notify;${'a'.repeat(max * 2)};${'b'.repeat(max * 2)}`), 'a'.repeat(max - 1) + '…')
  })
})
