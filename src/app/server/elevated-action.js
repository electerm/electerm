const { Writable } = require('node:stream')
const { supportsSudoFile, permissionDenied, readCache, runSudo } = require('./elevated-read')

// NUL delimiters preserve spaces and newlines. BSD stat for macOS, GNU find for Linux.
const listing = String.raw`
[ -d "$1" ] && [ ! -L "$1" ] || exit 2
cd -P "$1"
if [ "$(uname)" = Darwin ]; then
  for f in ./* ./.[!.]* ./..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    attrs=$(stat -f '%p %z %a %m %u %g' "$f")
    printf '%s\0%s\0' "$f" "$attrs"
  done
else
  exec find . -mindepth 1 -maxdepth 1 -printf '%f\0%y%m %s %A@ %T@ %U %G\0'
fi`

const move = `[ ! -e "$2" ] && [ ! -L "$2" ] || exit 3
if [ "$(uname)" = Darwin ]; then mv -n "$1" "$2"; else mv -nT "$1" "$2"; fi
[ ! -e "$1" ] && [ ! -L "$1" ] || exit 3`
const scripts = new Map([
  ['list', listing],
  ['touch', '[ ! -e "$1" ] && [ ! -L "$1" ] || exit 3; set -C; : > "$1"'],
  ['mkdir', 'exec mkdir "$1"'],
  ['rename', move],
  ['mv', move],
  ['rm', 'exec rm "$1"'],
  ['rmdir', '[ -d "$1" ] && [ ! -L "$1" ] || exit 2; exec rm -r "$1"'],
  ['chmod', '[ ! -L "$1" ] || exit 2; exec chmod "$2" "$1"']
])

function validPath (path) {
  return typeof path === 'string' && path.startsWith('/') &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(path) &&
    path.slice(1).split('/').every(part => part && part !== '.' && part !== '..')
}

function canRetry (session, func, args, error) {
  const action = func === 'listPage' ? 'list' : func
  if (func === 'listPage' && args?.[1]) return false
  if (!Array.isArray(args) || !scripts.has(action) || !validPath(args[0]) ||
    !supportsSudoFile(session.client, args[0], session.initOptions?.encode)) return false
  return permissionDenied(error) || (action === 'mv' && /: (permission denied|operation not permitted)$/i.test(error.message))
}

function parseListing (data) {
  if (!data.length) return []
  const fields = new TextDecoder('utf-8', { fatal: true }).decode(data).split('\0')
  if (fields.pop() !== '' || fields.length % 2) throw new Error('Incomplete directory listing')
  const items = []
  for (let i = 0; i < fields.length; i += 2) {
    const name = fields[i].replace(/^\.\//, '')
    const [bits, size, atime, mtime, owner, group] = fields[i + 1].split(' ')
    if (!name || name.includes('/') || name === '.' || name === '..' ||
      !/^(?:[a-z][0-7]{1,4}|[0-7]{5,6})$/.test(bits) ||
      ![size, atime, mtime, owner, group].every(n => Number.isFinite(Number(n)))) {
      throw new Error('Invalid directory entry')
    }
    const mode = /^[a-z]/.test(bits)
      ? ({ d: 0o040000, l: 0o120000 }[bits[0]] || 0o100000) | parseInt(bits.slice(1), 8)
      : parseInt(bits, 8)
    const type = { 0o040000: 'd', 0o120000: 'l' }[mode & 0o170000] || '-'
    items.push({ name, mode, type, size: Number(size), accessTime: atime * 1000, modifyTime: mtime * 1000, owner: Number(owner), group: Number(group) })
  }
  return items
}

async function sudoFileAction (session, action, path, target, password, reuse) {
  const script = scripts.get(action)
  const moving = action === 'rename' || action === 'mv'
  if (!script || session.closed || !validPath(path) ||
    !supportsSudoFile(session.client, path, session.initOptions?.encode) ||
    (moving && (!validPath(target) || target === path || target.startsWith(path + '/'))) ||
    (action === 'chmod' && (typeof target !== 'string' || !/^[0-7]{3}$/.test(target)))) {
    throw new Error('Invalid sudo file operation')
  }
  const chunks = []
  let bytes = 0
  const sink = new Writable({
    write (chunk, encoding, next) {
      bytes += chunk.length
      if (action !== 'list' || bytes > 16 * 1024 * 1024) return next(new Error('Unexpected or excessive sudo output'))
      chunks.push(chunk)
      next()
    }
  })
  const args = moving || action === 'chmod' ? [path, target] : [path]
  if (action === 'list') {
    return readCache(session).read(action, path, password ?? undefined, reuse, async credential => {
      const challenged = await runSudo(session.client, script, args, credential, sink)
      return { challenged, result: parseListing(Buffer.concat(chunks)) }
    })
  }
  await runSudo(session.client, script, args, password, sink)
  return true
}

module.exports = { sudoFileAction, canRetry, parseListing }
