const { test } = require('node:test')
const assert = require('node:assert/strict')
const net = require('node:net')
const tls = require('node:tls')
const { selfSignedCert, trustCertificate, startProxy, connected } = require('../common/connect-proxy')
const { EventEmitter } = require('node:events')
const { randomInt } = require('node:crypto')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const FtpSrv = require('@electerm/ftp-srv')
const FtpClient = require('../../app/server/ftp-client')
const { Ftp } = require('../../app/server/session-ftp')

// Exercise basic-ftp's real mode selection and response parsing, recording
// socket destinations without making connections to the advertised addresses.
function fixture (t, options, remoteAddress = '192.0.2.10') {
  const wrapper = new FtpClient(options)
  t.after(() => wrapper.close())
  const trace = []
  const context = {
    socket: { remoteAddress },
    log () {},
    request: async command => {
      trace.push(command)
      if (command === 'EPSV') return { code: 229, message: '229 Entering Extended Passive Mode (|||40001|)' }
      return { code: 227, message: '227 Entering Passive Mode (127,0,0,1,156,71)' }
    },
    _newSocket () {
      const socket = new EventEmitter()
      socket.setTimeout = () => {}
      socket.connect = ({ host, port }, ready) => {
        trace.push([host, port])
        if (port === 40001 && context.failEpsv) socket.emit('error', new Error('ECONNREFUSED'))
        else ready()
      }
      return socket
    }
  }
  return { trace, context, prepare: () => wrapper.client.prepareTransfer(context) }
}

test('old and default FTP bookmarks prefer EPSV and reject a different PASV host', async t => {
  for (const options of [undefined, { ignorePasvIp: false, disableEpsv: false }, { ignorePasvIp: 'false', disableEpsv: 'false' }]) {
    const { trace, context, prepare } = fixture(t, options)
    context.failEpsv = true
    await assert.rejects(prepare(), /PASV returned another host/)
    assert.deepEqual(trace, ['EPSV', ['192.0.2.10', 40001], 'PASV'])
  }
})

test('a proxy peer is not substituted for an unrelated PASV host', async t => {
  const { trace, context, prepare } = fixture(t, { proxy: 'socks5://proxy.example', ignorePasvIp: true, disableEpsv: true })
  context.failEpsv = true
  await assert.rejects(prepare(), /PASV returned another host/)
  assert.deepEqual(trace, ['EPSV', ['192.0.2.10', 40001], 'PASV'])
})

test('disabling EPSV alone preserves strict PASV host checking', async t => {
  const { trace, prepare } = fixture(t, { disableEpsv: true })
  await assert.rejects(prepare(), /PASV returned another host/)
  assert.deepEqual(trace, ['PASV'])
})

test('ignoring the PASV IP still prefers EPSV and falls back after an earlier success', async t => {
  const { trace, context, prepare } = fixture(t, { ignorePasvIp: true })
  await prepare()
  context.failEpsv = true
  await prepare()
  assert.deepEqual(trace, [
    'EPSV', ['192.0.2.10', 40001],
    'EPSV', ['192.0.2.10', 40001], 'PASV', ['192.0.2.10', 40007]
  ])
})

test('both options force PASV for IPv4-mapped peers but keep EPSV for IPv6', async t => {
  const options = { ignorePasvIp: true, disableEpsv: true }
  const mapped = fixture(t, options, '::ffff:192.0.2.10')
  await mapped.prepare()
  assert.deepEqual(mapped.trace, ['PASV', ['192.0.2.10', 40007]])
  const ipv6 = fixture(t, options, '2001:db8::1')
  await ipv6.prepare()
  assert.deepEqual(ipv6.trace, ['EPSV', ['2001:db8::1', 40001]])
})

test('FTP session uses the control peer for listings, uploads and downloads despite an unrelated PASV IP', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ftp-passive-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  // ftp-srv probes and then reopens each port. Avoid racing other workers
  // probing the same default port (1024) between those two steps.
  const firstPort = randomInt(20000, 48000)
  const server = new FtpSrv({
    url: 'ftp://127.0.0.1:0',
    endOnProcessSignal: false,
    pasv_min: firstPort,
    pasv_max: firstPort + 32,
    pasv_url: '203.0.113.55',
    blacklist: ['EPSV']
  })
  server.on('login', (_, resolve) => resolve({ root }))
  await server.listen()
  t.after(() => server.close())
  const bookmark = { host: '127.0.0.1', port: server.server.address().port, user: 'test', password: 'test' }
  await assert.rejects(new Ftp(bookmark).list('/'), /PASV returned another host/)
  const session = new Ftp({ ...bookmark, ignorePasvIp: true, disableEpsv: true })
  await session.writeFile('/hello.txt', 'hello')
  assert.deepEqual((await session.list('/')).map(entry => entry.name), ['hello.txt'])
  assert.equal(await session.readFile('/hello.txt'), 'hello')
})

for (const secure of [false, true]) {
  test(`${secure ? 'FTPS' : 'FTP'} tunnels listings and file transfers through HTTPS`, {
    skip: !tls.setDefaultCACertificates, timeout: 20000
  }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'ftp-proxy-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const credentials = selfSignedCert()
    trustCertificate(t, credentials.cert)
    const firstPort = randomInt(20000, 48000)
    const server = new FtpSrv({
      url: 'ftp://127.0.0.1:0',
      endOnProcessSignal: false,
      pasv_min: firstPort,
      pasv_max: firstPort + 32,
      pasv_url: '203.0.113.55',
      blacklist: secure ? [] : ['EPSV'],
      tls: secure ? credentials : undefined
    })
    server.on('login', (_, resolve) => resolve({ root }))
    await server.listen()
    const port = server.server.address().port
    const requests = []
    const proxy = await startProxy(t, (request, socket) => {
      requests.push(request.url)
      const target = Number(request.url.split(':')[1])
      if (target !== port && !(target >= firstPort && target <= firstPort + 32)) return socket.destroy()
      const peer = net.connect(target, '127.0.0.1', () => {
        socket.write(connected)
        socket.pipe(peer).pipe(socket)
      })
      peer.on('error', () => socket.destroy())
      socket.on('close', () => peer.destroy())
    }, credentials)
    t.after(() => server.close())
    const session = new Ftp({ proxy, host: 'localhost', port, secure, user: 'test', password: 'test' })
    const progress = []
    await session.withOperationClient(async client => {
      client.trackProgress(info => progress.push(info))
      await session.writeFile('/sample.txt', 'sample', undefined, client)
      assert.equal(progress.at(-1).bytes, 6)
      assert.equal(await session.readFile('/sample.txt', client), 'sample')
      assert.equal(progress.at(-1).bytes, 6)
      assert.equal(progress.at(-1).bytesOverall, 12)
      assert.deepEqual((await session.list('/', client)).map(entry => entry.name), ['sample.txt'])
    })
    assert.equal(requests.length, 4)
    assert.equal(requests.shift(), `localhost:${port}`)
    for (const authority of requests) assert.match(authority, /^localhost:\d+$/)
  })
}

test('a SOCKS download keeps bytes that arrive before the FTP transfer reply', { timeout: 5000 }, async t => {
  const { createServer, auth } = require('socksv5-server')
  const { once } = require('node:events')
  const { createInterface } = require('node:readline')
  let data
  const server = createServer(({ dstPort }, accept) => {
    const socket = accept(true)
    socket.on('error', () => {})
    if (dstPort === 40001) {
      data = socket
      return
    }
    socket.write('220 Ready\r\n')
    const commands = createInterface({ input: socket })
    commands.on('error', err => {
      if (err.code !== 'ECONNRESET') throw err
    })
    commands.on('line', line => {
      const command = line.split(' ')[0]
      if (command === 'QUIT') return socket.end()
      if (command === 'RETR') {
        // Independent control and data channels can deliver these in either order.
        data.write('prefix')
        setTimeout(() => {
          socket.write('150 Opening data channel\r\n')
          data.end('suffix')
          socket.write('226 Complete\r\n')
        }, 50)
        return
      }
      const replies = { USER: '230 Logged in', EPSV: '229 Entering Extended Passive Mode (|||40001|)' }
      socket.write((replies[command] || '200 OK') + '\r\n')
    })
  })
  server.useAuth(auth.NoneAuth())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const proxy = `socks5://127.0.0.1:${server.address().port}`
  const session = new Ftp({ proxy, host: 'ftp.invalid', user: 'test' })
  await session.withOperationClient(async client => {
    const progress = []
    client.trackProgress(info => progress.push(info))
    assert.equal(await session.readFile('/sample.txt', client), 'prefixsuffix')
    assert.equal(progress.at(-1).bytes, 12)
    assert.equal(progress.at(-1).bytesOverall, 12)
  })
})
