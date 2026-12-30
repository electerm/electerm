/**
 * A proxy given by IPv6 address did not work over either proxy type: a URL
 * hostname keeps the brackets around the literal ('[::1]'), and both branches
 * handed that string to something that resolves it as a name -- net.connect
 * for socks, dns.lookup through http.request for an http proxy -- so it died
 * with `getaddrinfo ENOTFOUND [::1]`.
 *
 * #4643 fixed the socks branch. The http branch is covered here too, and both
 * are exercised against a real listener on ::1 rather than against the option
 * object, because the bracket only breaks on the way to the socket: a test of
 * proxyAddress() alone still passes with the fix unwired from `options.proxy`.
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const net = require('net')
const tls = require('tls')
const { selfSignedCert, trustCertificate, startProxy, connected } = require('../common/connect-proxy')
const { once } = require('events')
const { createServer, auth } = require('socksv5-server')

const socks = require('../../app/server/socks')
const { buildProxyString } = require('../../app/lib/build-proxy')
const { parseQuickConnect } = require('../../app/common/parse-quick-connect')
const { proxyAddress } = socks

const V6 = '::1'

function listen (onConnection, host = V6) {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      socket.on('error', () => {})
      onConnection(socket)
    })
    server.once('error', reject)
    server.listen(0, host, () => resolve({ server, port: server.address().port }))
  })
}

function close (server) {
  return new Promise(resolve => server.close(resolve))
}

// answers the no-auth handshake and the CONNECT request, then says hello
function startSocks5Proxy () {
  const seen = []
  return listen(socket => {
    socket.once('data', () => {
      socket.write(Buffer.from([5, 0]))
      socket.once('data', chunk => {
        seen.push(chunk)
        socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
        socket.write('connected')
      })
    })
  }).then(proxy => ({ ...proxy, seen }))
}

// answers CONNECT and keeps the request line, so the Host header can be checked
function startHttpProxy (host = V6) {
  const seen = []
  return listen(socket => {
    socket.once('data', chunk => {
      seen.push(chunk.toString())
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\nconnected')
    })
  }, host).then(proxy => ({ ...proxy, seen }))
}

test('ipv4 proxy hosts are passed as ipaddress', () => {
  assert.deepEqual(proxyAddress(new URL('socks5://127.0.0.1:1080').hostname), { ipaddress: '127.0.0.1' })
})

test('ipv6 proxy hosts lose the URL brackets and count as ipaddress', () => {
  assert.deepEqual(proxyAddress(new URL('socks5://[::1]:1080').hostname), { ipaddress: '::1' })
  assert.deepEqual(proxyAddress(new URL('socks5://u:p@[fe80::1]:1080').hostname), { ipaddress: 'fe80::1' })
  assert.deepEqual(
    proxyAddress(new URL('socks4://[2001:db8:85a3::8a2e:370:7334]:1080').hostname),
    { ipaddress: '2001:db8:85a3::8a2e:370:7334' }
  )
})

test('names are passed as host', () => {
  assert.deepEqual(proxyAddress(new URL('socks5://proxy.example.com:1080').hostname), { host: 'proxy.example.com' })
})

test('a socks5 proxy given by ipv6 address is reachable', async () => {
  const proxy = await startSocks5Proxy()
  try {
    const { socket } = await socks({
      host: 'example.com',
      port: 80,
      proxy: `socks5://[${V6}]:${proxy.port}`,
      readyTimeout: 5000
    })
    const [data] = await once(socket, 'data')
    socket.destroy()
    assert.equal(data.toString(), 'connected')
    assert.ok(proxy.seen[0].includes('example.com'), 'CONNECT reached the proxy')
  } finally {
    await close(proxy.server)
  }
})

test('an IPv6 HTTP proxy receives the destination authority in Host', async () => {
  const proxy = await startHttpProxy()
  try {
    const { socket } = await socks({
      host: 'example.com',
      port: 80,
      proxy: `http://[${V6}]:${proxy.port}`,
      readyTimeout: 5000
    })
    socket.destroy()
    assert.match(proxy.seen[0], /^CONNECT example\.com:80 HTTP\/1\.1\r\n/)
    assert.match(proxy.seen[0], /^Host: example\.com:80$/im)
  } finally {
    await close(proxy.server)
  }
})

test('HTTP CONNECT brackets the IPv6 destination exactly once', async () => {
  const proxy = await startHttpProxy('127.0.0.1')
  try {
    const { host, port } = parseQuickConnect('ftp://[2001:db8::1]:2121')
    for (const destination of [host, '[2001:db8::1]']) {
      const { socket } = await socks({
        host: destination,
        port,
        proxy: `http://127.0.0.1:${proxy.port}`,
        readyTimeout: 5000
      })
      socket.destroy()
      const request = proxy.seen.shift()
      assert.equal(request.split('\r\n')[0], 'CONNECT [2001:db8::1]:2121 HTTP/1.1')
      assert.ok(request.includes('Host: [2001:db8::1]:2121'))
    }
  } finally {
    await close(proxy.server)
  }
})

test('an http proxy given by ipv4 address still works', async () => {
  const proxy = await startHttpProxy('127.0.0.1')
  try {
    const { socket } = await socks({
      host: 'example.com',
      port: 80,
      proxy: `http://127.0.0.1:${proxy.port}`,
      readyTimeout: 5000
    })
    socket.destroy()
    assert.match(proxy.seen[0], /^Host: example\.com:80$/im)
  } finally {
    await close(proxy.server)
  }
})

test('legacy proxy fields are encoded once on migration and bookmark import', async () => {
  const { fixBookmarks } = await import('../../client/common/db-fix.js')
  const legacy = {
    proxyType: 5,
    proxyIp: '127.0.0.1',
    proxyPort: 1080,
    proxyUsername: 'team%40user',
    proxyPassword: 'pass%41#/?'
  }
  const expected = 'socks5://team%2540user:pass%2541%23%2F%3F@127.0.0.1:1080'
  assert.equal(buildProxyString(legacy), expected)
  const malformed = { ...legacy, proxyUsername: '\ud800🔑' }
  const bookmarks = fixBookmarks([{ proxy: malformed }, { proxy: legacy }, { proxy: expected }])
  assert.equal(decodeURIComponent(new URL(bookmarks[0].proxy).username), '\uFFFD🔑')
  assert.equal(bookmarks[1].proxy, expected)
  assert.equal(bookmarks[2].proxy, expected)
})

// typed as is, percent-encoded, and with a % that is not an escape
const credentials = [
  ['team%2540user:pass%2541%23%2F%3F', 'team%40user', 'pass%41#/?'],
  ['user:p@ss=word', 'user', 'p@ss=word'],
  ['corp%5Cuser:p%40ss%23w%2Ford', 'corp\\user', 'p@ss#w/ord'],
  ['user:50%off@', 'user', '50%off@']
]

test('a socks5 proxy gets the plain user name and password', async () => {
  const seen = []
  const server = createServer((info, accept) => accept(true).end('connected'))
  server.useAuth(auth.UserPasswordAuth((username, password, allow) => {
    seen.push([username, password])
    allow(true)
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const [typed, ...expected] of credentials) {
      const { socket } = await socks({
        host: 'example.com',
        port: 80,
        proxy: `socks5://${typed}@127.0.0.1:${server.address().port}`,
        readyTimeout: 5000
      })
      socket.destroy()
      assert.deepEqual(seen.pop(), expected)
    }
  } finally {
    await close(server)
  }
})

test('an http proxy gets the plain user name and password', async () => {
  const proxy = await startHttpProxy('127.0.0.1')
  try {
    for (const [typed, username, password] of credentials) {
      const { socket } = await socks({
        host: 'example.com',
        port: 80,
        proxy: `http://${typed}@127.0.0.1:${proxy.port}`,
        readyTimeout: 5000
      })
      socket.destroy()
      const [, encoded] = /^Proxy-Authorization: Basic (.+)$/im.exec(proxy.seen.pop())
      assert.equal(Buffer.from(encoded, 'base64').toString(), `${username}:${password}`)
    }
  } finally {
    await close(proxy.server)
  }
})

test('HTTPS verifies the proxy identity and preserves a greeting sent with CONNECT', {
  skip: !tls.setDefaultCACertificates, timeout: 10000
}, async t => {
  const credentials = selfSignedCert()
  const seen = []
  const greeting = 'SSH-2.0-test\r\n'
  const proxy = await startProxy(t, (request, socket) => {
    seen.push([socket.servername, request.url, request.headers.host])
    socket.write(connected + greeting)
    socket.once('data', data => socket.end(data))
  }, credentials)
  const options = { host: 'example.com', port: 22, proxy, readyTimeout: 5000 }
  await assert.rejects(socks(options), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })
  trustCertificate(t, credentials.cert)
  for (const hostname of ['127.0.0.1', 'localhost']) {
    const { socket } = await socks({ ...options, proxy: proxy.replace('127.0.0.1', hostname) })
    try {
      assert.equal(socket.authorized, true)
      assert.deepEqual(seen.shift(), [hostname === 'localhost' ? 'localhost' : false, 'example.com:22', 'example.com:22'])
      const [banner] = await once(socket, 'data')
      assert.equal(banner.toString(), greeting)
      socket.write('ping')
      const [data] = await once(socket, 'data')
      assert.equal(data.toString(), 'ping')
    } finally {
      socket.destroy()
    }
  }
})

test('a rejected CONNECT closes the socket and reports the proxy status', { timeout: 5000 }, async t => {
  const closed = []
  const proxy = await startProxy(t, (request, socket) => {
    closed.push(once(socket, 'end'))
    socket.resume()
    socket.write('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n')
  })
  await assert.rejects(socks({ proxy, host: 'example.com', port: 22 }), /Proxy CONNECT failed .*407/)
  await Promise.all(closed)
})

test('a proxy that never answers CONNECT cannot hold a session open', { timeout: 5000 }, async t => {
  const proxy = await startProxy(t, () => {})
  await assert.rejects(socks({ proxy, host: 'example.com', port: 22, readyTimeout: 100 }), /CONNECT timed out/)
})

test('socks:// without a version number is SOCKS5', async () => {
  const versions = []
  const proxy = await listen(socket => {
    socket.once('data', chunk => {
      versions.push(chunk[0])
      socket.destroy()
    })
  }, '127.0.0.1')
  try {
    for (const scheme of ['socks', 'socks5', 'socks5h', 'socks4', 'socks4a']) {
      await assert.rejects(socks({
        host: 'example.com',
        port: 22,
        proxy: `${scheme}://127.0.0.1:${proxy.port}`,
        readyTimeout: 5000
      }))
    }
    assert.deepEqual(versions, [5, 5, 5, 4, 4])
  } finally {
    await close(proxy.server)
  }
})
