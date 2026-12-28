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
  const link = fs.promises.link
  const readdir = fs.promises.readdir
  t.mock.method(fs.promises, 'readdir', async (...args) => {
    return (await readdir(...args)).sort((a, b) => a.name.localeCompare(b.name))
  })
  let calls = 0
  t.mock.method(fs.promises, 'link', (from, to) => {
    return ++calls === 4 ? Promise.reject(new Error('rename failed')) : link(from, to)
  })
  const result = await widgetRun({ directory, template: 'photo-{n}.{ext}' })
  assert.equal(result.error, 'rename failed')
  assert.deepEqual(readFiles(directory), {
    'a.jpg': 'a.jpg', 'photo-1.jpg': 'photo-1.jpg', 'photo-2.jpg': 'photo-2.jpg'
  })
})

test('a destination created after preflight survives', async t => {
  const directory = createFiles(t, ['a.jpg'])
  const link = fs.promises.link
  t.mock.method(fs.promises, 'link', (from, to) => {
    fs.writeFileSync(to, 'late', { flag: 'wx' })
    return link(from, to)
  })
  const result = await widgetRun({ directory, template: 'b.jpg' })
  assert.equal(result.success, false)
  assert.deepEqual(readFiles(directory), { 'a.jpg': 'a.jpg', 'b.jpg': 'late' })
})

test('rollback preserves occupied names and reports stranded files', async t => {
  const directory = createFiles(t, ['a.jpg', 'photo-1.jpg', 'photo-2.jpg'])
  const link = fs.promises.link
  const readdir = fs.promises.readdir
  t.mock.method(fs.promises, 'readdir', async (...args) => {
    return (await readdir(...args)).sort((a, b) => a.name.localeCompare(b.name))
  })
  let calls = 0
  t.mock.method(fs.promises, 'link', (from, to) => {
    calls++
    if (calls === 5 || calls === 7) throw new Error('link failed')
    return link(from, to)
  })
  const result = await widgetRun({ directory, template: 'photo-{n}.{ext}' })
  assert.equal(result.success, false)
  assert.match(result.error, /Rollback incomplete/)
  const files = readFiles(directory)
  assert.deepEqual(Object.values(files).sort(), ['a.jpg', 'photo-1.jpg', 'photo-2.jpg'])
  const parked = Object.keys(files).find(name => name.startsWith('.electerm-rename-'))
  assert.ok(parked && result.error.includes(parked))
})

test('a failed source unlink removes the extra link', async t => {
  const directory = createFiles(t, ['a.jpg'])
  const unlink = fs.promises.unlink
  t.mock.method(fs.promises, 'unlink', file => {
    if (path.basename(file) === 'a.jpg') throw new Error('unlink failed')
    return unlink(file)
  })
  const result = await widgetRun({ directory, template: 'b.jpg' })
  assert.equal(result.error, 'unlink failed')
  assert.deepEqual(readFiles(directory), { 'a.jpg': 'a.jpg' })
})

test('the date and the time of a new name are in the same time zone', async t => {
  const { TZ } = process.env
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ
    else process.env.TZ = TZ
  })
  // At any moment, at least one of these zones has another date than UTC.
  for (const zone of ['Etc/GMT-14', 'Etc/GMT+12']) {
    process.env.TZ = zone
    const directory = createFiles(t, ['a.jpg'])
    const { birthtime } = fs.statSync(path.join(directory, 'a.jpg'), { bigint: true })
    const result = await widgetRun({ directory, template: '{date}_{time}.{ext}' })
    assert.equal(result.success, true)
    // The Swedish format is 2026-12-28 08:30:00
    const expected = birthtime.toLocaleString('sv-SE').replace(' ', '_').replaceAll(':', '-')
    assert.deepEqual(Object.keys(readFiles(directory)), [`${expected}.jpg`])
  }
})
