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
    remove: async path => {
      if (folders[path]) throw new FTPError({ code: 550, message: '550 Is a directory.' })
      removed.push(path)
    },
    removeEmptyDir: async path => {
      if (path === '/site' && !removed.includes('/site/index.html')) {
        throw new FTPError({ code: 550, message: '550 Directory not empty.' })
      }
      removed.push(path + '/')
    },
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

test('a failed second listing during MCP deletion never traverses a link', async () => {
  const { ftp, client, removed } = createFtp()
  assert.equal((await ftp.stat('/www')).isDirectory, true)
  const list = client.list
  const error = new FTPError({ code: 450, message: 'Listing temporarily unavailable' })
  client.list = async path => {
    if (path === '/') throw error
    return list(path)
  }
  await assert.rejects(ftp.rmdir('/www'), error)
  assert.deepEqual(removed, [])
})

test('rmdir requires a confirmed directory or link in the parent listing', async () => {
  const { ftp, client, removed } = createFtp()
  const listed = []
  client.list = async path => {
    listed.push(path)
    return [{ name: 'unknown', type: 0 }, { name: 'file', type: 1 }]
  }
  for (const path of ['/missing', '/unknown', '/file', '/', '/site/.', '/site/..']) {
    await assert.rejects(ftp.rmdir(path))
  }
  assert.deepEqual(listed, ['/', '/', '/'])
  assert.deepEqual(removed, [])
})

test('rmdir unlinks trailing-slash and relative links without probing their targets', async () => {
  const { ftp, client, removed } = createFtp()
  client.pwd = client.cd = client.lastMod = assert.fail
  client.list = async path => {
    assert.equal(path, '.')
    return [{ name: 'www', type: 3 }]
  }
  await ftp.rmdir('www///')
  assert.deepEqual(removed, ['www'])
})

test('copy refuses folder links before creating directories in the source', async () => {
  const { ftp, client } = createFtp()
  const created = []
  client.ensureDir = async path => { created.push(path) }
  for (const [from, to] of [
    ['/www', '/site/www'],
    ['/site', '/www'],
    ['/site', '/site/copy'],
    ['/site', '/www/copy'],
    ['/site', 'site/copy'],
    ['/site', '/www/../copy']
  ]) {
    await assert.rejects(ftp.cp(from, to), /Cannot copy/, from + ' to ' + to)
  }
  assert.deepEqual(created, [])
})

test('copy checks the final name inside existing destination folders', async () => {
  const { ftp, client } = createFtp()
  const writes = []
  ftp.copyFile = client.ensureDir = async path => { writes.push(path) }
  await assert.rejects(ftp.cp('/site/index.html', '/site/'), /onto itself/)
  await assert.rejects(ftp.cp('/www/index.html', '/site/index.html'), /onto itself/)
  const list = client.list
  client.list = async path => {
    if (path === '/') return [...await list(path), { name: 'dest', type: 2 }]
    if (path === '/dest') return [{ name: 'site', type: 3, link: '/site' }]
    return list(path)
  }
  await assert.rejects(ftp.cp('/site', '/dest'), /through an FTP link/)
  assert.deepEqual(writes, [])
})

test('directory-only paths must never turn into file copies', async () => {
  const { ftp } = createFtp()
  const copies = []
  ftp.copyFile = async (from, to) => copies.push([from, to])
  for (const suffix of ['/', '/.']) {
    await assert.rejects(ftp.cp('/site/index.html', '/file.txt' + suffix), /directory/)
    await assert.rejects(ftp.cp('/file.txt', '/missing' + suffix), /directory/)
    await assert.rejects(ftp.cp('/file.txt' + suffix, '/new'), /directory/)
  }
  assert.deepEqual(copies, [])
  await ftp.cp('/file.txt', '/site/.')
  assert.deepEqual(copies, [['/file.txt', '/site/file.txt']])
})

test('merging a directory never follows a nested destination link', async () => {
  const { ftp, client } = createFtp()
  const list = client.list
  client.list = async path => {
    if (path === '/') return [...await list(path), { name: 'dest', type: 2 }]
    if (path === '/dest') return [{ name: 'site', type: 2 }]
    if (path === '/dest/site') return [{ name: 'sub', type: 3, link: '/site' }]
    if (path === '/site') return [{ name: 'sub', type: 2 }]
    return list(path)
  }
  const created = []
  client.ensureDir = async path => { created.push(path) }
  await assert.rejects(ftp.cp('/site', '/dest'), /through an FTP link/)
  assert.deepEqual(created, [])
})

test('a differently cased or unlisted alias cannot feed a copy back into its source', async () => {
  for (const alias of ['/WWW', '/hidden']) {
    const { ftp, client } = createFtp()
    const list = client.list
    const dirs = new Set(['/site'])
    const resolve = path => path.replace(alias, '/site')
    client.list = async path => {
      if (path === '/') return list(path)
      const prefix = resolve(path) + '/'
      return [...dirs].filter(dir => dir.startsWith(prefix) && !dir.slice(prefix.length).includes('/'))
        .map(dir => ({ name: dir.slice(prefix.length), type: 2 }))
    }
    client.cd = async path => {
      if (path !== '/' && !dirs.has(resolve(path))) throw new FTPError({ code: 550, message: 'Missing' })
    }
    client.ensureDir = async path => {
      assert.ok(dirs.size < 4, 'copy recursed into its own output')
      dirs.add(resolve(path))
    }
    await assert.rejects(ftp.cp('/site', alias + '/copy'), /Cannot copy/)
    assert.deepEqual([...dirs], ['/site'])
  }
})

test('check nested source links before writing and preserve file links', async () => {
  const { ftp, client } = createFtp()
  const list = client.list
  const cd = client.cd
  const writes = []
  client.list = async path => path === '/site'
    ? [{ name: 'index.html', type: 1 }, { name: 'link', type: 3 }]
    : list(path)
  client.cd = async path => cd(path === '/site/link' ? '/site' : path)
  client.ensureDir = async path => writes.push(path)
  ftp.copyFile = async (from, to) => writes.push(to)
  await assert.rejects(ftp.cp('/site', '/backup'), /directory link/)
  assert.deepEqual(writes, [])
  client.cd = cd
  await ftp.cp('/site', '/backup')
  assert.deepEqual(writes, ['/backup', '/backup/index.html', '/backup/link'])
})

test('copy still transfers file links as files', async () => {
  const { ftp } = createFtp()
  const copies = []
  ftp.copyFile = async (from, to) => copies.push([from, to])
  await ftp.cp('/link.txt', '/site')
  assert.deepEqual(copies, [['/link.txt', '/site/link.txt']])
})

test('a file in an open linked folder can be copied without listing its ancestors', async () => {
  const { ftp, client } = createFtp()
  const list = client.list
  client.list = async path => {
    if (path === '/') throw new FTPError({ code: 550, message: 'Root listing denied' })
    return list(path)
  }
  const copies = []
  ftp.copyFile = async (from, to) => copies.push([from, to])
  await ftp.cp('/www/index.html', '/backup/index.html')
  await ftp.cp('/site/index.html', '/backup/other.html')
  assert.deepEqual(copies, [
    ['/www/index.html', '/backup/index.html'],
    ['/site/index.html', '/backup/other.html']
  ])
})

test('copy a real subfolder selected inside an open directory link', async () => {
  const { ftp, client } = createFtp()
  const list = client.list
  client.list = async path => {
    if (path === '/www') return [{ name: 'images', type: 2 }]
    if (path === '/www/images') return [{ name: 'logo', type: 1 }]
    return list(path)
  }
  const writes = []
  client.ensureDir = async path => writes.push(path)
  ftp.copyFile = async (from, to) => writes.push([from, to])
  await ftp.cp('/www/images', '/backup')
  assert.deepEqual(writes, ['/backup', ['/www/images/logo', '/backup/logo']])
})

test('directory copies require the immediate listings but tolerate restricted ancestors', async () => {
  const { ftp, client } = createFtp()
  const writes = []
  const denied = new FTPError({ code: 550, message: 'Listing denied' })
  client.list = async path => {
    if (path === '/data') return [{ name: 'inbox', type: 2 }]
    if (path === '/data/inbox') return [{ name: 'file', type: 1 }]
    if (path === '/backup') return []
    throw denied
  }
  client.ensureDir = async path => writes.push(path)
  ftp.copyFile = async (from, to) => writes.push(to)
  await assert.rejects(ftp.cp('/data/inbox', '/blocked/snapshot'), denied)
  assert.deepEqual(writes, [])
  await ftp.cp('/data/inbox', '/backup/snapshot')
  assert.deepEqual(writes, ['/backup/snapshot', '/backup/snapshot/file'])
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
