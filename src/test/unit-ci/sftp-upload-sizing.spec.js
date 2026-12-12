process.env.NODE_ENV = 'development'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const Module = require('node:module')

test('SFTP upload sizes writes for the active channel and file', async t => {
  const load = Module._load
  const stub = t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'original-fs' ? fs : load.call(this, name, ...args)
  })
  const { Transfer } = require('../../app/server/transfer')
  stub.mock.restore()

  const dir = fs.mkdtempSync(join(tmpdir(), 'sftp-upload-sizing-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const localPath = join(dir, 'upload')
  const KiB = 1024
  const window = 2 * 1024 * KiB
  const cases = [
    { name: 'large upload', limit: 256 * KiB, chunk: 128 * KiB, requests: 16 },
    { name: 'shared channel after dedicated channel refusal', shared: true, limit: 128 * KiB, chunk: 128 * KiB, requests: 16 },
    { name: 'small file', limit: 256 * KiB, size: 96 * KiB, chunk: 32 * KiB, requests: 3 },
    { name: 'smaller advertised writes', limit: 16 * KiB, chunk: 16 * KiB, requests: 64 },
    { name: 'unnegotiated', limit: undefined, chunk: 32 * KiB, requests: 64 },
    { name: 'custom concurrency', limit: 256 * KiB, options: { concurrency: 4 }, chunk: 32 * KiB, requests: 4 },
    { name: 'custom chunk size', limit: 256 * KiB, options: { chunkSize: 16 * KiB }, chunk: 16 * KiB, requests: 64 },
    { name: 'no room for data', limit: 0, error: true }
  ]
  for (const c of cases) {
    await t.test(c.name, async () => {
      const size = c.size || window + 7
      fs.writeFileSync(localPath, Buffer.alloc(size))
      const handle = Buffer.from('test-handle')
      const writes = []
      let closed = false
      const active = {
        outgoing: { state: 'open' },
        open (path, mode, cb) { cb(null, handle) },
        close (h, cb) {
          closed = true
          cb()
        },
        getMaxWriteLength (h) {
          assert.equal(h, handle)
          return c.limit
        },
        write (h, buffer, offset, length, position, cb) {
          writes.push({ position, length, bufferLength: buffer.length })
          setImmediate(cb)
        }
      }
      const completed = new Promise((resolve, reject) => {
        const transfer = new Transfer({
          id: 'upload',
          type: 'upload',
          localPath,
          remotePath: '/remote',
          sftp: c.shared ? active : {},
          conn: {
            sftp (cb) {
              if (c.shared) return cb(new Error('unavailable'))
              cb(null, active)
            }
          },
          options: c.options,
          ws: {
            s (msg) {
              if (msg.error) return reject(new Error(msg.error.message))
              if (msg.id === 'transfer:end:upload') resolve()
            }
          }
        })
        transfer.onData = () => {}
      })
      if (c.error) {
        await assert.rejects(completed, /packet limit/)
        assert.equal(writes.length, 0)
      } else {
        await completed
        writes.sort((a, b) => a.position - b.position)
        assert.equal(writes.length, Math.ceil(size / c.chunk))
        for (const [i, write] of writes.entries()) {
          assert.equal(write.position, i * c.chunk)
          assert.equal(write.length, Math.min(c.chunk, size - write.position))
          assert.equal(write.bufferLength, c.chunk * c.requests)
        }
      }
      assert.ok(closed)
    })
  }
})
