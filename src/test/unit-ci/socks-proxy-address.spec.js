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
const forge = require('node-forge')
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

test('an http proxy given by ipv6 address is reachable, with a bracketed Host header', async () => {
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
    // `host` is what goes in the Host header, and an ipv6 literal needs the
    // brackets there even though the connection address must not have them
    assert.ok(
      proxy.seen[0].includes(`Host: [${V6}]:${proxy.port}`),
      `Host header was ${JSON.stringify(proxy.seen[0])}`
    )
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
      assert.equal(proxy.seen.shift().split('\r\n')[0], 'CONNECT [2001:db8::1]:2121 HTTP/1.1')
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
    assert.ok(proxy.seen[0].includes(`Host: 127.0.0.1:${proxy.port}`))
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

// a certificate for 127.0.0.1 that signs itself
function selfSignedCert () {
  const keys = forge.pki.rsa.generateKeyPair(2048)
  const cert = forge.pki.createCertificate()
  const subject = [{ name: 'commonName', value: '127.0.0.1' }]
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(Date.now() - 60 * 1000)
  cert.validity.notAfter = new Date(Date.now() + 3600 * 1000)
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return {
    key: forge.pki.privateKeyToPem(keys.privateKey),
    cert: forge.pki.certificateToPem(cert)
  }
}

test('an https proxy is spoken to over TLS, and its certificate is checked', async () => {
  const seen = []
  const server = tls.createServer(selfSignedCert(), socket => {
    socket.on('error', () => {})
    socket.once('data', chunk => {
      seen.push(chunk.toString())
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      socket.once('data', data => socket.end(data))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const options = {
    host: 'example.com',
    port: 22,
    proxy: `https://127.0.0.1:${server.address().port}`,
    readyTimeout: 5000
  }
  const rejectUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED
  try {
    await assert.rejects(socks(options), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })
    // the system does not trust the test certificate
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    const { socket } = await socks(options)
    socket.write('ping')
    const [data] = await once(socket, 'data')
    socket.destroy()
    assert.equal(data.toString(), 'ping')
    assert.match(seen[0], /^CONNECT example\.com:22 HTTP\/1\.1\r\n/)
  } finally {
    if (rejectUnauthorized === undefined) {
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    } else {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = rejectUnauthorized
    }
    await close(server)
  }
})
