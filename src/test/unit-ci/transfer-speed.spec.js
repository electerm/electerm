const { test } = require('node:test')
const assert = require('node:assert/strict')

test('footer sums active transfer rates before rounding and ignores inactive tasks', async () => {
  const { transferSpeed } = await import('../../client/components/file-transfer/transfer-speed-format.js')
  const now = 5000
  const task = { inited: true, startTime: 4000, transferred: 750000 }
  assert.equal(transferSpeed([], now), '0.0KB/s')
  assert.equal(transferSpeed([
    { ...task, inited: false },
    { ...task, pausing: true },
    { ...task, error: 'failed' },
    { inited: true },
    { ...task, transferred: 1040 },
    { ...task, transferred: 2080, startTime: 3000 }
  ], now), '2.1KB/s')
  assert.equal(transferSpeed([task, { ...task, startTime: 2000, transferred: 2250000 }], now), '1.5MB/s')
})
