const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { verifyRelease } = require('../../build/bin/verify-r2-release')

const installer = { Key: 'r/electerm-mac10-x64.dmg', Size: 3 }
const blockmap = { Key: installer.Key + '.blockmap', Size: 1 }
const previous = { Key: 'r/old.dmg', Size: 5 }

function assets (t, files = [installer, blockmap]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-assets-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const { Key, Size } of files) {
    fs.writeFileSync(path.join(dir, path.basename(Key)), Buffer.alloc(Size))
  }
  return dir
}

test('R2 cleanup keeps an installer listed after its blockmap and deletes only obsolete keys', t => {
  const deleted = []
  let lists = 0
  verifyRelease(assets(t), (operation, flag, value) => {
    if (operation === 'list-objects-v2') {
      assert.deepEqual([flag, value], ['--prefix', 'r/'])
      lists++
      return { Contents: lists === 1 ? [blockmap, installer, previous] : [installer, blockmap] }
    }
    assert.deepEqual([operation, flag], ['delete-objects', '--delete'])
    deleted.push(...JSON.parse(value).Objects)
    return {}
  })
  assert.deepEqual(deleted, [{ Key: previous.Key }])
  assert.equal(lists, 2)
})

test('empty, incomplete and wrong-size releases cannot trigger cleanup', t => {
  function listOnly (Contents) {
    return operation => {
      assert.equal(operation, 'list-objects-v2')
      return { Contents }
    }
  }
  assert.throws(() => verifyRelease(assets(t, []), listOnly([previous])), /No release assets/)
  const dir = assets(t)
  assert.throws(() => verifyRelease(dir, listOnly([blockmap, previous])), /Missing R2 object/)
  assert.throws(() => verifyRelease(dir, listOnly([blockmap, { ...installer, Size: 2 }, previous])), /Wrong size/)
  verifyRelease(dir, listOnly([blockmap, installer]))
})

test('verification fails if cleanup loses a current object or leaves an old one', t => {
  const dir = assets(t)
  function afterCleanup (contents) {
    const listings = [[blockmap, installer, previous], contents]
    return operation => operation === 'list-objects-v2' ? { Contents: listings.shift() } : {}
  }
  assert.throws(() => verifyRelease(dir, afterCleanup([blockmap])), /Missing R2 object: r\/electerm-mac10-x64\.dmg/)
  assert.throws(() => verifyRelease(dir, afterCleanup([installer, blockmap, previous])), /Unexpected R2 objects/)
})

test('a successful delete request with per-object errors fails the job', t => {
  const aws = operation => operation === 'delete-objects'
    ? { Errors: [{ Key: previous.Key }] }
    : { Contents: [blockmap, installer, previous] }
  assert.throws(() => verifyRelease(assets(t), aws), /R2 cleanup failed/)
})
