/**
 * An FTP listing marks a link as such, but electerm showed links as plain
 * files, so a folder behind a link could not be opened.
 */
const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')
const { FTPError } = require('basic-ftp')
const { Ftp } = require('../../app/server/session-ftp')

let code
before(async () => {
  const input = require.resolve('../../client/components/sftp/file-item.tsx')
  const real = /constants\/transfer|build-const|file-read|resolve/
  const { output } = await build({ input, external: id => id !== input && !real.test(id), write: false, output: { format: 'cjs' } })
  code = output[0].code
})

// A server with /site/index.html, /file.txt and the links www -> site,
// link.txt -> file.txt and broken -> nowhere.
function createFtp () {
  const removed = []
  const links = { '/www': '/site' }
  const site = [{ name: 'index.html', type: 1, size: 5 }]
  const folders = {
    '/site': site,
    '/': [
      { name: 'site', type: 2, size: 0 },
      { name: 'file.txt', type: 1, size: 9 },
      { name: 'www', type: 3, size: 4, link: 'site' },
      { name: 'link.txt', type: 3, size: 8, link: 'file.txt' },
      { name: 'broken', type: 3, size: 7, link: 'nowhere' }
    ]
  }
  const folder = path => folders[links[path] || path]
  let cwd = '/'
  const client = {
    pwd: async () => cwd,
    cd: async path => {
      if (!folder(path)) throw new FTPError({ code: 550, message: '550 Failed to change directory.' })
      cwd = links[path] || path
    },
    list: async path => folder(path) || [],
    lastMod: async () => undefined,
    remove: async path => { removed.push(path) },
    removeDir: async path => { removed.push(path + '/') },
    close: async () => {}
  }
  const ftp = new Ftp({}, null, true)
  ftp.createOperationClient = async () => client
  return { ftp, client, removed }
}

test('an FTP listing keeps links apart from files and folders', async () => {
  const { ftp } = createFtp()
  const list = await ftp.list('/')
  assert.deepEqual(list.map(item => [item.name, item.type]), [
    ['site', 'd'], ['file.txt', '-'], ['www', 'l'], ['link.txt', 'l'], ['broken', 'l']
  ])
})

test('stat tells a link to a folder from other links', async () => {
  const { ftp, client } = createFtp()
  const result = {}
  for (const name of ['site', 'file.txt', 'www', 'link.txt', 'broken']) {
    const stat = await ftp.stat('/' + name)
    result[name] = [stat.isDirectory, stat.isSymbolicLink]
  }
  assert.deepEqual(result, {
    site: [true, false],
    'file.txt': [false, false],
    www: [true, true],
    'link.txt': [false, true],
    broken: [false, true]
  })
  assert.equal(await client.pwd(), '/')

  client.cd = async () => { throw new Error('Client is closed') }
  await assert.rejects(ftp.stat('/www'), /Client is closed/)
})

test('deleting a link to a folder keeps the files of that folder', async () => {
  const { ftp, removed } = createFtp()
  await ftp.rmdir('/www')
  assert.deepEqual(removed, ['/www'])
  await ftp.rmdir('/site')
  assert.deepEqual(removed.slice(1), ['/site/index.html', '/site/'])
})

test('opening a link enters a folder and edits a file', async () => {
  for (const [name, isFtp, leave, expected] of [
    ['www', true, false, 'enter www'],
    ['www', true, true, ''],
    ['link.txt', true, false, 'edit'],
    ['broken', true, false, 'edit'],
    ['www', false, false, 'edit']
  ]) {
    const { ftp } = createFtp()
    const module = {}
    const uid = () => 'ID'
    const stubs = {
      react: require('react'),
      '../../common/uid': uid,
      '../../common/uid.ts': uid,
      '../../common/time.ts': { remoteStatTimes: () => ({}) },
      '../../common/constants': { typeMap: { local: 'local', remote: 'remote' }, maxEditFileSize: 1000 }
    }
    const window = { pre: { sep: '/' }, store: {} }
    runInNewContext(code, { module, TextEncoder, window, clearTimeout, require: name => stubs[name] || {} })
    const Row = module.exports
    const file = { type: 'remote', path: '/', name, id: '1', size: 4, isSymbol: true, isDirectory: false }
    const opened = []
    const row = new Row({
      file,
      isFtp,
      tab: { id: 'a', host: 'h' },
      sftp: {
        stat: async path => {
          const stat = await ftp.stat(path)
          if (leave) row.domRef.current = null
          return stat
        }
      },
      browseDirectory: (type, name) => opened.push('enter ' + name)
    })
    row.domRef.current = {}
    row.editFile = () => opened.push('edit')
    await row.transferOrEnterDirectory()
    assert.equal(opened.join(), expected, name)
  }
})
