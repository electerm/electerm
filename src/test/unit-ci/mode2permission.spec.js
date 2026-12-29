const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let mode2permission
let permission2mode

describe('mode2permission', () => {
  before(async () => {
    const mod = await import('../../client/common/mode2permission.js')
    mode2permission = mod.mode2permission
    permission2mode = mod.permission2mode
  })

  test('every permission digit 0-7 maps to the right bits', () => {
    const expected = {
      0: { read: false, write: false, exec: false },
      1: { read: false, write: false, exec: true },
      2: { read: false, write: true, exec: false },
      3: { read: false, write: true, exec: true },
      4: { read: true, write: false, exec: false },
      5: { read: true, write: false, exec: true },
      6: { read: true, write: true, exec: false },
      7: { read: true, write: true, exec: true }
    }
    for (let d = 0; d <= 7; d++) {
      const mode = parseInt('' + d + d + d, 8)
      const perms = mode2permission(mode)
      for (const { permission } of perms) {
        assert.deepStrictEqual(permission, expected[d], 'digit ' + d)
      }
    }
  })

  test('mode round-trips with and without file type bits', () => {
    for (let mode = 0; mode <= 0o777; mode++) {
      const expected = mode.toString(8).padStart(3, '0')
      assert.strictEqual(permission2mode(mode2permission(mode)), expected)
      assert.strictEqual(permission2mode(mode2permission(0o100000 | mode)), expected)
    }
  })
})
