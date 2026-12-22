const { test } = require('node:test')
const assert = require('node:assert/strict')

test('all 512 POSIX permission combinations round-trip with and without file type bits', async () => {
  const { mode2permission, permission2mode } = await import('../../client/common/mode2permission.js')
  for (let bits = 0; bits <= 0o777; bits++) {
    for (const type of [0, 0o040000, 0o100000]) {
      const rows = mode2permission(type | bits)
      assert.equal(permission2mode(rows), bits.toString(8).padStart(3, '0'))
      const flags = rows.flatMap(({ permission }) => [permission.read, permission.write, permission.exec])
      assert.equal(flags.map(Number).join(''), bits.toString(2).padStart(9, '0'))
    }
  }
})
