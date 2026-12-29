const fs = require('fs')
const path = require('path')

// Let the OS follow nested links before evaluating '..' in a link target.
// The JS implementation can collapse it against the link's parent instead.
const realPath = process.platform === 'win32' ? fs.realpathSync : fs.realpathSync.native

function virtualPath (input) {
  // On Unix a backslash is a literal character, including in READDIR results.
  const name = process.platform === 'win32' ? input.replace(/\\/g, '/') : input
  return path.posix.normalize('/' + name)
}

function checkInside (root, target) {
  const rel = path.relative(root, target)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    const err = new Error('path escapes root')
    err.code = 'EACCES'
    throw err
  }
}

// root is the canonical directory captured at server startup.
function confine (root, input, operation) {
  const target = path.join(root, virtualPath(input))
  checkInside(root, target)
  // LSTAT and REMOVE act on the link itself, including a broken link. A
  // trailing separator requires directory resolution even for those calls.
  const noFollow = operation === 'LSTAT' || operation === 'REMOVE'
  let cur = path.resolve(target)
  if (noFollow && cur !== root && !target.endsWith(path.sep)) {
    cur = path.dirname(cur)
  }
  // Allow creation below an existing directory. lstat stops at dangling links
  // so realpath rejects them instead of treating them as new filenames.
  while (cur !== root && !fs.lstatSync(cur, { throwIfNoEntry: false })) {
    cur = path.dirname(cur)
  }
  checkInside(root, realPath(cur))
  return target
}

module.exports = { virtualPath, confine, realPath }
