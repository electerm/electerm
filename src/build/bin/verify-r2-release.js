const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const prefix = 'r/'

function s3api (operation, ...args) {
  const output = execFileSync('aws', [
    's3api', operation, '--bucket', process.env.CF_R2_BUCKET, '--output', 'json', ...args
  ], { encoding: 'utf8' })
  return JSON.parse(output)
}

function verifyRelease (directory, aws = s3api) {
  const expected = new Map()
  for (const name of fs.readdirSync(directory, { recursive: true })) {
    const stat = fs.statSync(path.join(directory, name))
    if (stat.isFile()) expected.set(prefix + name.split(path.sep).join('/'), stat.size)
  }
  if (!expected.size) throw new Error('No release assets to verify')

  // R2 can list an installer after its .blockmap. Compare exact keys regardless of order.
  function checkUploads () {
    const { Contents = [] } = aws('list-objects-v2', '--prefix', prefix)
    const remaining = new Map(Contents.map(({ Key, Size }) => [Key, Size]))
    for (const [key, size] of expected) {
      if (!remaining.has(key)) throw new Error(`Missing R2 object: ${key}`)
      if (remaining.get(key) !== size) {
        throw new Error(`Wrong size for ${key}. Expected ${size} bytes, found ${remaining.get(key)}.`)
      }
      remaining.delete(key)
    }
    return [...remaining.keys()].filter(key => key.startsWith(prefix))
  }

  const obsolete = checkUploads()
  for (let i = 0; i < obsolete.length; i += 1000) {
    const Objects = obsolete.slice(i, i + 1000).map(Key => ({ Key }))
    const { Errors = [] } = aws('delete-objects', '--delete', JSON.stringify({ Objects }))
    if (Errors.length) throw new Error(`R2 cleanup failed: ${JSON.stringify(Errors)}`)
  }
  if (obsolete.length) {
    const remaining = checkUploads()
    if (remaining.length) throw new Error(`Unexpected R2 objects: ${remaining.join(', ')}`)
  }
  console.log(`Verified ${expected.size} release assets. Obsolete objects removed: ${obsolete.length}.`)
}

if (require.main === module) verifyRelease('release-assets')

module.exports = { verifyRelease }
