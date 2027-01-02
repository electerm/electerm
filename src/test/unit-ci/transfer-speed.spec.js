const { test } = require('node:test')
const assert = require('node:assert/strict')

test('footer sums active transfer rates before rounding and ignores inactive tasks', async () => {
  const { transferSummary } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  const now = 5000
  const task = { inited: true, startTime: 4000, transferred: 750000 }
  assert.equal(transferSummary([], now).speed, '0.0KB/s')
  assert.equal(transferSummary([
    { ...task, inited: false },
    { ...task, pausing: true },
    { ...task, error: 'failed' },
    { inited: true },
    { ...task, transferred: 1040 },
    { ...task, transferred: 2080, startTime: 3000 }
  ], now).speed, '2.1KB/s')
  assert.equal(transferSummary([task, { ...task, startTime: 2000, transferred: 2250000 }], now).speed, '1.5MB/s')
})

test('footer moves to MB/s once the KB/s figure rounds to 1000', async () => {
  const { transferSummary } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  const speedOf = transferred => transferSummary([{ inited: true, startTime: 4000, transferred }], 5000).speed
  assert.equal(speedOf(999940), '999.9KB/s')
  assert.equal(speedOf(999960), '1.0MB/s')
  assert.equal(speedOf(1000000), '1.0MB/s')
})

test('footer shows queue progress by size and falls back to bytes for unknown totals', async () => {
  const { transferSummary } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  const upload = { transferred: 300, totalBytes: 500 }
  const folder = { fromFile: { isDirectory: true, size: 4096 } }
  assert.equal(transferSummary([upload]).progress, '60%')
  assert.equal(transferSummary([upload, { fromFile: { size: 1000 } }]).progress, '20%')
  assert.equal(transferSummary([upload, folder]).progress, '300 B')
  assert.equal(transferSummary([{ ...upload, totalBytes: null, fromFile: { size: 500 } }]).progress, '300 B')
  assert.equal(transferSummary([upload, { ...folder, totalBytes: 500 }]).progress, '30%')
})

test('passed and left time pad minutes and seconds with zeros', async (t) => {
  const { computePassedTime, computeLeftTime } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  const now = 1e12
  t.mock.timers.enable({ apis: ['Date'], now })
  const times = [
    [59, '59s'],
    [60, '1:00'],
    [65, '1:05'],
    [110, '1:50'],
    [3600, '1:00:00'],
    [3903, '1:05:03'],
    [90245, '1d 1:04:05'],
    [31 * 86400, '>30d']
  ]
  for (const [seconds, expected] of times) {
    const ms = seconds * 1000
    assert.equal(computePassedTime(now - ms), expected)
    // half is done at 1 byte per ms, so the same time is left
    assert.equal(computeLeftTime(ms, ms * 2, now - ms).leftTime, expected)
  }
})

test('per-job progress leaves unknown folder totals open until a known total arrives', async t => {
  const { transferProgress } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  t.mock.timers.enable({ apis: ['Date'], now: 2000 })
  const partial = transferProgress({ transferred: 500, total: null }, 4096, 1000)
  assert.equal(partial.percent, null)
  assert.equal(partial.leftTime, null)
  assert.equal(partial.totalBytes, null)
  const known = transferProgress({ transferred: 500, total: 1000 }, 4096, 1000)
  assert.equal(known.percent, 50)
  assert.equal(known.leftTimeInt, 1000)
  assert.equal(transferProgress(0, 0, 1000).percent, 100)
})

test('overshooting a known transfer total never shows negative remaining time', async t => {
  const { transferProgress } = await import('../../client/components/file-transfer/transfer-speed-format.ts')
  t.mock.timers.enable({ apis: ['Date'], now: 2000 })
  for (const [progress, fileSize] of [[101, 100], [{ transferred: 101, total: 100 }, 4096]]) {
    await t.test(typeof progress === 'number' ? 'file' : 'folder', () => {
      const overrun = transferProgress(progress, fileSize, 1000)
      assert.equal(overrun.percent, 100)
      assert.equal(overrun.leftTime, '0s')
      assert.equal(overrun.leftTimeInt, 0)
    })
  }
})
