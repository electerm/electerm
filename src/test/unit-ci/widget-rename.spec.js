const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { widgetRun } = require('../../app/widgets/widget-rename')

// every file contains its original name
function createFiles (t, names) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-rename-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  for (const name of names) fs.writeFileSync(path.join(directory, name), name)
  return directory
}

function readFiles (directory) {
  return Object.fromEntries(fs.readdirSync(directory).sort().map(name => {
    return [name, fs.readFileSync(path.join(directory, name), 'utf8')]
  }))
}

test('renaming keeps files that already have one of the new names', async t => {
  const directory = createFiles(t, ['a.jpg', 'photo-1.jpg', 'photo-2.jpg'])
  const result = await widgetRun({ directory, template: 'photo-{n}.{ext}' })
  assert.equal(result.success, true)
  const files = readFiles(directory)
  assert.deepEqual(Object.keys(files), ['photo-1.jpg', 'photo-2.jpg', 'photo-3.jpg'])
  assert.deepEqual(Object.values(files).sort(), ['a.jpg', 'photo-1.jpg', 'photo-2.jpg'])
})

test('a relative directory works like an absolute one', async t => {
  const directory = createFiles(t, ['a.jpg', 'photo-1.jpg'])
  const result = await widgetRun({
    directory: path.relative(process.cwd(), directory),
    template: 'photo-{n}.{ext}'
  })
  assert.equal(result.success, true)
  assert.deepEqual(Object.values(readFiles(directory)).sort(), ['a.jpg', 'photo-1.jpg'])
})

test('two files with the same new name are not renamed', async t => {
  const names = ['a.jpg', 'b.jpg']
  const directory = createFiles(t, names)
  const result = await widgetRun({ directory, template: 'photo.{ext}' })
  assert.equal(result.success, false)
  assert.match(result.error, /photo\.jpg/)
  assert.deepEqual(readFiles(directory), { 'a.jpg': 'a.jpg', 'b.jpg': 'b.jpg' })
})

test('a file outside the selected types is not overwritten', async t => {
  const directory = createFiles(t, ['a.jpg', 'photo-1.txt'])
  const result = await widgetRun({ directory, template: 'photo-{n}.txt', fileTypes: 'jpg' })
  assert.equal(result.success, false)
  assert.deepEqual(readFiles(directory), { 'a.jpg': 'a.jpg', 'photo-1.txt': 'photo-1.txt' })
})

test('a failed rename puts the other files back', async t => {
  const directory = createFiles(t, ['a.jpg', 'photo-1.jpg', 'photo-2.jpg'])
  const rename = fs.promises.rename
  let calls = 0
  t.mock.method(fs.promises, 'rename', (from, to) => {
    return ++calls === 4 ? Promise.reject(new Error('rename failed')) : rename(from, to)
  })
  const result = await widgetRun({ directory, template: 'photo-{n}.{ext}' })
  assert.equal(result.error, 'rename failed')
  assert.deepEqual(readFiles(directory), {
    'a.jpg': 'a.jpg', 'photo-1.jpg': 'photo-1.jpg', 'photo-2.jpg': 'photo-2.jpg'
  })
})
