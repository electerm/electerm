const http = require('node:http')
const https = require('node:https')
const tls = require('node:tls')
const { once } = require('node:events')
const forge = require('node-forge')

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
  cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }, { type: 2, value: 'localhost' }] }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return {
    key: forge.pki.privateKeyToPem(keys.privateKey),
    cert: forge.pki.certificateToPem(cert)
  }
}

function trustCertificate (t, cert) {
  const defaults = tls.getCACertificates('default')
  t.after(() => tls.setDefaultCACertificates(defaults))
  tls.setDefaultCACertificates([cert])
}

async function startProxy (t, connect, credentials) {
  const server = credentials ? https.createServer(credentials) : http.createServer()
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
  })
  server.on('connect', (request, socket) => {
    socket.on('error', () => {})
    connect(request, socket)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    return new Promise(resolve => server.close(resolve))
  })
  return `${credentials ? 'https' : 'http'}://127.0.0.1:${server.address().port}`
}

const connected = 'HTTP/1.1 200 Connection Established\r\n\r\n'
module.exports = { selfSignedCert, trustCertificate, startProxy, connected }
