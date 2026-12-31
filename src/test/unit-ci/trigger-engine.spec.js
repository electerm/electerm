const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const loadEngine = () => import('../../client/components/terminal/automation/trigger-engine.js')
const loadStrip = () => import('../../client/components/terminal/automation/strip-ansi.js')
const loadKeys = () => import('../../client/components/terminal/automation/keys.js')

function rule (over = {}) {
  return {
    id: over.id || 'r1',
    name: 'test',
    enabled: true,
    match: { type: 'text', value: '--More--', caseSensitive: false },
    action: { type: 'send', value: ' ' },
    sendEnter: false,
    mode: 'cooldown',
    cooldownMs: 500,
    ...over
  }
}

describe('trigger-engine', () => {
  test('moves preserve once, cooldown and split matches, including a cancelled move', async () => {
    const { default: TriggerEngine } = await loadEngine()
    for (const cancel of [false, true]) {
      const sent = []
      const create = () => {
        const engine = new TriggerEngine({ send: data => sent.push(data), now: () => 2500 })
        engine.setTriggers(['once', 'cooldown', 'repeat'].map(mode => rule({
          id: mode, mode, match: { value: mode }, action: { type: 'send', value: mode }
        })))
        return engine
      }
      const source = create()
      source.push('once cooldown ')
      source.push('repeat rep\x1b[3', true)
      assert.deepEqual(sent, ['once', 'cooldown'])
      const resumed = cancel ? source : create()
      resumed.resumeMove(cancel ? undefined : structuredClone(source.getMoveState()))
      assert.deepEqual(sent, ['once', 'cooldown', 'repeat'])
      resumed.push('1meat once cooldown')
      assert.deepEqual(sent, ['once', 'cooldown', 'repeat', 'repeat'])
    }
  })

  test('a busy move defers actions in order even after the output buffer rolls over', async () => {
    const { default: TriggerEngine } = await loadEngine()
    for (const cancel of [false, true]) {
      let now = 1000
      const sent = []
      const create = () => {
        const engine = new TriggerEngine({ send: data => sent.push(data), now: () => now })
        engine.setTriggers(['once', 'cooldown'].map(mode => rule({
          id: mode, mode, match: { value: mode }, action: { type: 'send', value: mode }
        })))
        return engine
      }
      const source = create()
      source.push('cooldown ', true)
      source.push('once cooldown ', true)
      now += 1000
      source.push('once cooldown ', true)
      source.push('x'.repeat(32768), true)
      source.push('x'.repeat(32768), true)
      assert.deepEqual(sent, [])
      const resumed = cancel ? source : create()
      resumed.resumeMove(cancel ? undefined : structuredClone(source.getMoveState()))
      resumed.resumeMove()
      resumed.push('once cooldown ')
      assert.deepEqual(sent, ['cooldown', 'once', 'cooldown'])
    }
  })

  test('new or edited rules cannot match output from before the move', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const source = new TriggerEngine()
    source.setTriggers([rule()])
    source.push('--More-- --Mo', true)
    const sent = []
    const target = new TriggerEngine({ send: data => sent.push(data) })
    target.setTriggers([rule({ action: { value: 'changed' } }), rule({ id: 'new' })])
    target.resumeMove(source.getMoveState())
    target.push('re--')
    assert.deepEqual(sent, [])
  })

  test('fires send action on text match with cooldown', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule()])
    eng.push('some output\n--More--\n')
    assert.equal(sent.length, 1)
    assert.equal(sent[0], ' ')
    // same chunk again: cooldown suppresses (buffer still contains match)
    eng.push('x')
    assert.equal(sent.length, 1)
  })

  test('matches text whose color code is split across chunks', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const esc = String.fromCharCode(27)
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({
      match: { type: 'text', value: 'password', caseSensitive: false },
      action: { type: 'send', value: 'secret' }
    })])
    // an ssh style break in the middle of the color code
    eng.push('Pass' + esc + '[3')
    assert.equal(sent.length, 0)
    eng.push('2mword: ')
    assert.equal(sent.length, 1)
    assert.equal(sent[0], 'secret')
  })

  test('never re-fires a previous match when unrelated output arrives', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ mode: 'repeat', cooldownMs: 0 })])
    eng.push('--More--')
    eng.push('\n')
    eng.push('unrelated output')
    assert.equal(sent.length, 1)
  })

  test('cooldown applies only to new matches and consumes suppressed matches', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    let now = 1000
    const eng = new TriggerEngine({ send: (p) => sent.push(p), now: () => now })
    eng.setTriggers([rule({ cooldownMs: 100 })])
    eng.push('--More--')
    now = 1050
    eng.push('--More--')
    now = 1200
    eng.push('unrelated output')
    assert.equal(sent.length, 1)
    eng.push('--More--')
    assert.equal(sent.length, 2)
  })

  test('repeat mode fires once for each new stream match', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ mode: 'repeat', cooldownMs: 0 })])
    eng.push('--More----More--')
    assert.equal(sent.length, 2)
    eng.push('x--More--')
    assert.equal(sent.length, 3)
  })

  test('a greedy regex rooted in old output is not a new match', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({
      mode: 'repeat',
      match: { type: 'regex', value: 'prompt.*', caseSensitive: false }
    })])
    eng.push('prompt: first')
    eng.push(' and more text')
    assert.equal(sent.length, 1)
    eng.push('\nprompt: second')
    assert.equal(sent.length, 2)
  })

  test('a newly enabled or edited rule ignores buffered history', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.push('--More--')
    eng.setTriggers([rule({ mode: 'repeat' })])
    eng.push('unrelated')
    assert.equal(sent.length, 0)
    eng.push('--More--')
    assert.equal(sent.length, 1)
  })

  test('matches split across chunks', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule()])
    eng.push('--Mo')
    assert.equal(sent.length, 0)
    eng.push('re--')
    assert.equal(sent.length, 1)
  })

  test('regex match is case-insensitive by default', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({
      match: { type: 'regex', value: 'press any key', caseSensitive: false }
    })])
    eng.push('PRESS ANY KEY to continue')
    assert.equal(sent.length, 1)
  })

  test('once mode fires only once', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ mode: 'once', cooldownMs: 0 })])
    eng.push('--More--')
    eng.push('--More--')
    eng.push('--More--')
    assert.equal(sent.length, 1)
  })

  test('disabled rules never fire', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ enabled: false })])
    eng.push('--More--')
    assert.equal(sent.length, 0)
  })

  test('ansi sequences are stripped before matching', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const esc = String.fromCharCode(27)
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule()])
    eng.push(`${esc}[31m--Mo${esc}[0mre--`)
    assert.equal(sent.length, 1)
  })

  test('sendEnter appends carriage return', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ action: { type: 'send', value: 'yes' }, sendEnter: true })])
    eng.push('--More--')
    assert.equal(sent[0], 'yes\r')
  })

  test('sendEnter can send a carriage return without text', async () => {
    const { default: TriggerEngine } = await loadEngine()
    const sent = []
    const eng = new TriggerEngine({ send: (p) => sent.push(p) })
    eng.setTriggers([rule({ action: { type: 'send', value: '' }, sendEnter: true })])
    eng.push('--More--')
    assert.equal(sent[0], '\r')
  })

  test('validateTriggers rejects bad rules', async () => {
    const { validateTriggers } = await loadEngine()
    assert.deepEqual(validateTriggers([{ name: 'x' }]).length, 1)
    assert.deepEqual(validateTriggers([{ match: { type: 'regex', value: '([' } }]).length, 1)
    assert.deepEqual(validateTriggers([rule()]), [])
  })
})

describe('strip-ansi and keys', () => {
  test('stripAnsi removes csi sequences', async () => {
    const { stripAnsi } = await loadStrip()
    const esc = String.fromCharCode(27)
    assert.equal(stripAnsi(`${esc}[31mhi${esc}[0m`), 'hi')
  })

  test('createAnsiDecoder joins an escape sequence split across chunks', async () => {
    const { createAnsiDecoder } = await loadStrip()
    const esc = String.fromCharCode(27)
    const dec = createAnsiDecoder()
    assert.equal(dec.push('Pass' + esc + '[3'), 'Pass')
    assert.equal(dec.push('2mword:'), 'word:')
    assert.equal(dec.push(' done'), ' done')
  })

  test('createAnsiDecoder keeps text when no sequence is pending', async () => {
    const { createAnsiDecoder } = await loadStrip()
    const esc = String.fromCharCode(27)
    const dec = createAnsiDecoder()
    assert.equal(dec.push('plain'), 'plain')
    assert.equal(dec.push(esc + '[1mbold' + esc + '[0m'), 'bold')
    assert.equal(dec.push(' tail'), ' tail')
  })

  test('createAnsiDecoder drops a pending sequence on reset', async () => {
    const { createAnsiDecoder } = await loadStrip()
    const esc = String.fromCharCode(27)
    const dec = createAnsiDecoder()
    dec.push('x' + esc + '[3')
    dec.reset()
    // the pending half is gone, so what follows is plain text
    assert.equal(dec.push('2mnew'), '2mnew')
  })

  test('expandControlChars handles escapes', async () => {
    const { expandControlChars } = await loadKeys()
    assert.equal(expandControlChars('a\\r\\n\\x41^M'), 'a\r\nA\r')
  })
})
