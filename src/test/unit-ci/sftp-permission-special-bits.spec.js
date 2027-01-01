const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

// Bundle one component of the file panel, keeping the permission conversion.
async function compile (name) {
  const input = require.resolve(`../../client/components/sftp/${name}.tsx`)
  const real = /mode2permission|parse-int10/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  return output[0].code
}

let modalCode
let rowCode
before(async () => {
  [modalCode, rowCode] = await Promise.all(['file-info-modal', 'file-item'].map(compile))
})

function load (code, filesRef) {
  const module = {}
  const stubs = {
    react: require('react'),
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lodash-es': require('lodash-es'),
    '../common/ref': { filesRef },
    '../../common/constants': { typeMap: { local: 'local', remote: 'remote' } },
    '../../common/resolve': { fileEntryPath: file => file.path + '/' + file.name }
  }
  runInNewContext(code, {
    module,
    window: { store: {}, translate: key => key },
    require: name => stubs[name] || {}
  })
  return module.exports
}

// Open the permission editor on a listed entry, click some of its switches,
// press Submit and return the mode that goes to chmod.
async function submit ({ mode, isDirectory }, clicks = []) {
  const filesRef = new Map()
  const Modal = load(modalCode, filesRef)
  const Row = load(rowCode, filesRef)
  const sent = []
  const file = { id: 'f', type: 'remote', path: '/srv', name: 'shared', mode, isDirectory }
  const row = new Row({
    file,
    sftp: { chmod: async (path, permission) => sent.push(permission) },
    remoteList () {}
  })
  filesRef.set(row.id, row)
  const modal = new Modal({})
  modal.setState = state => Object.assign(modal.state, state)
  global.window = { store: {} }
  try {
    modal.showFileModeModal({}, file, row.id)
    for (const [who, what] of clicks) modal.onChangePermission(who, what)
    modal.handleSubmit()
  } finally {
    delete global.window
  }
  return sent[0]
}

test('a shared folder keeps its setgid bit when the group gets write access', async () => {
  assert.equal(await submit({ mode: 0o42755, isDirectory: true }, [['group', 'write']]), '2775')
})

test('a missing mode cannot be saved as 000, while explicit zero and octal modes are editable', async () => {
  assert.equal(await submit({ mode: undefined, isDirectory: true }), undefined)
  assert.equal(await submit({ mode: 0, isDirectory: false }), '000')
  assert.equal(await submit({ mode: '2755', isDirectory: true }, [['group', 'write']]), '2775')
})

test('saving a folder unchanged keeps setuid, setgid and sticky', async () => {
  assert.equal(await submit({ mode: 0o41777, isDirectory: true }), '1777')
  assert.equal(await submit({ mode: 0o46750, isDirectory: true }), '6750')
  assert.equal(await submit({ mode: 0o42064, isDirectory: true }), '2064')
  assert.equal(await submit({ mode: 0o43000, isDirectory: true }), '3000')
})

test('folders without special bits and all files are saved as before', async () => {
  assert.equal(await submit({ mode: 0o40755, isDirectory: true }), '755')
  assert.equal(await submit({ mode: 0o100644, isDirectory: false }), '644')
  assert.equal(await submit({ mode: 0o104755, isDirectory: false }), '755')
  assert.equal(await submit({ mode: 0o40070, isDirectory: true }), '070')
  // FTP listings carry no mode
  assert.equal(await submit({ mode: 0o777, isDirectory: true }), '777')
})
