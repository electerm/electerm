process.env.NODE_ENV = 'development'
process.env.tokenElecterm = 'fixture-token'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createDesktopDocuments } = require('../../app/lib/desktop-documents')
const authorization = require('../../app/server/desktop-authorization')
const { verifyWs } = require('../../app/server/dispatch-center')

test('standalone common websocket keeps its original auth setting', t => {
  t.after(() => { delete process.env.requireAuth })
  const req = { query: { token: 'fixture-token' } }
  for (const value of ['', 'no', 'false', '0']) {
    process.env.requireAuth = value
    assert.doesNotThrow(() => verifyWs(req))
  }
  process.env.requireAuth = 'yes'
  assert.throws(() => verifyWs(req), /auth required/)
})

test('native WebSocket grants belong to a live document and end with its backend', t => {
  process.env.desktopDocumentAuth = '1'
  t.after(() => { delete process.env.desktopDocumentAuth })
  const pipe = new EventEmitter()
  pipe.connected = true
  pipe.send = msg => pipe.emit('message', msg)
  authorization.listen(pipe)
  const documents = createDesktopDocuments(pipe)
  const first = new EventEmitter()
  const second = new EventEmitter()
  const original = documents.current(first)
  const other = documents.current(second)
  const verify = token => verifyWs({ query: { token } })
  assert.throws(() => verify(original), /auth required/)
  assert.equal(documents.authorize(original), true)
  assert.equal(documents.authorize(other), true)
  first.emit('did-navigate-in-page')
  assert.equal(verify(original), original)
  first.emit('did-navigate')
  assert.throws(() => verify(original), /auth required/)
  assert.equal(documents.authorize(original), false)
  assert.throws(() => verify(documents.current(first)), /auth required/)
  assert.equal(verify(other), other)
  pipe.connected = false
  pipe.emit('disconnect')
  documents.close()
  assert.throws(() => verify(other), /auth required/)
})
