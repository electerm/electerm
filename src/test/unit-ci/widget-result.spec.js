const { test } = require('node:test')
const assert = require('node:assert/strict')
const { widgetRunResult, widgetActionResult, widgetAIConfigFromResult } = require('../../client/components/widgets/widget-result.ts')
const { widgetRowKey } = require('../../client/components/widgets/row-key.ts')

test('widget run messages, failures and instance details remain distinct', () => {
  const serverInfo = { url: 'http://localhost:1234', path: '/fixture' }
  const instance = widgetRunResult({ instanceId: 'one', serverInfo, msg: 'started' })
  assert.equal(instance.instanceId, 'one')
  assert.equal(widgetRunResult({ instanceId: 123 }).instanceId, 123)
  assert.equal(instance.msg, 'started')
  assert.deepEqual(instance.serverInfo, serverInfo)
  assert.equal(widgetRunResult({ success: false, error: 'failed' }).success, false)
  assert.equal(widgetRunResult({ success: true }).instanceId, undefined)
  assert.equal(widgetRunResult({ msg: {} }).msg, undefined)
  assert.equal(widgetRunResult({ serverInfo: { url: {} } }).serverInfo.url, undefined)
  assert.throws(() => widgetRunResult(null), /no result/)
})

test('config widget tables retain row identity, action targets and hidden fields', () => {
  const fixture = require('../fixtures/widgets/form-demo/main.js')
  const raw = fixture.run({ host: 'example.test', port: 22, passphrase: 'fixture' })
  const result = widgetActionResult(raw)
  assert.equal(result.messageType, 'success')
  assert.equal(result.details[1].secret, true)
  assert.equal(result.buttons[1].action, 'offerBookmarks')
  assert.equal(result.table.rowButtons[0].action, 'openRow')
  assert.deepEqual(result.table.columns[2].dataIndex, ['endpoints', 0, 'host'])
  assert.equal(typeof result.table.columns[2].key, 'string')
  assert.equal(result.table.rows, raw.table.rows)
  const row = raw.table.rows[0]
  const key = widgetRowKey(row)
  assert.match(key, /^r\d+$/)
  assert.equal(widgetRowKey(result.table.rows[0]), key)
  assert.notEqual(widgetRowKey({ ...row }), key)
})

test('numeric columns and row actions retain the original array row', () => {
  const row = ['demo.local', 22]
  const raw = { table: { columns: [{ key: 0 }, { key: 1 }], rows: [row] } }
  const { table } = widgetActionResult(raw)
  assert.equal(table.rows, raw.table.rows)
  assert.equal(table.rows[0], row)
  assert.deepEqual(table.columns.map(col => col.dataIndex), [0, 1])
})

test('malformed widget fields cannot turn into a model offer or a row action', () => {
  const aiConfig = { baseURLAI: 'https://example.test', modelAI: 'model' }
  assert.equal(widgetAIConfigFromResult({ aiConfig }), aiConfig)
  assert.equal(widgetAIConfigFromResult({ aiConfig: { ...aiConfig, modelAI: [] } }), undefined)
  assert.equal(widgetAIConfigFromResult({ aiConfig: { modelAI: 'model' } }), undefined)
  const row = { name: 'valid' }
  const result = widgetActionResult({
    details: null,
    table: { columns: 'name', rows: [null, row, 1], rowButtons: [null, { action: [] }] }
  })
  assert.deepEqual(result.details, [])
  assert.deepEqual(result.table.columns, [])
  assert.deepEqual(result.table.rows, [null, row, 1])
  assert.equal(result.table.rowButtons[0].action, undefined)
})
