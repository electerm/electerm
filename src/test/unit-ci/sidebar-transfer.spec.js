const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { autoRun, manage } = require('@electerm/manate')

test('dropping on a transfer icon uses the row geometry and reorders the live queue once', async t => {
  const input = require.resolve('../../client/components/sidebar/transport-ui.tsx')
  const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
  const module = {}
  const stubs = {
    '@electerm/manate': require('@electerm/manate'),
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../common/drop-position': require('../../client/common/drop-position.ts')
  }
  const store = manage({ fileTransfers: [{ id: 1 }, { id: '1' }, { id: 'c' }] })
  runInNewContext(output[0].code, {
    module,
    window: { store, translate: key => key },
    require: name => stubs[name] || {}
  })
  const row = (id, index) => module.exports({ transfer: { id }, index }).props
  const first = row(1, 0)
  const last = row('c', 2)
  const data = new Map()
  const dataTransfer = { setData: data.set.bind(data), getData: data.get.bind(data) }
  first.onDragStart({ currentTarget: { getAttribute: () => '1' }, dataTransfer })

  // A new transfer can arrive between drag start and drop.
  store.fileTransfers.unshift({ id: 'new' })
  const states = []
  const watch = autoRun(() => states.push(store.fileTransfers.map(task => task.id)))
  watch.start()
  t.after(() => watch.stop())
  const drop = {
    preventDefault () {},
    dataTransfer,
    clientY: 75,
    target: { getBoundingClientRect: () => ({ top: 70, height: 20 }) },
    currentTarget: {
      getAttribute: () => 'c',
      getBoundingClientRect: () => ({ top: 0, height: 100 }),
      classList: { remove () {} }
    }
  }
  for (const text of ['', '{bad', 'null']) {
    last.onDrop({ ...drop, dataTransfer: { getData: () => text } })
  }
  last.onDrop(drop)
  assert.deepEqual(states, [['new', 1, '1', 'c'], ['new', '1', 'c', 1]])
})
