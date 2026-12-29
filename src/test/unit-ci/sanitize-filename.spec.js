const { describe, it, before } = require('node:test')
const assert = require('node:assert/strict')

// Server-side (CJS) — used by zmodem, xmodem, trzsz
const sanitizeApp = require('../../../src/app/common/sanitize-filename')

function runTests (getFn) {
  it('preserves leading dot (hidden file names)', () => {
    const s = getFn()
    assert.strictEqual(s('.env'), '.env')
    assert.strictEqual(s('.gitignore'), '.gitignore')
    assert.strictEqual(s('.htaccess'), '.htaccess')
    assert.strictEqual(s('.bashrc'), '.bashrc')
    assert.strictEqual(s('.config'), '.config')
  })

  it('preserves double-leading dots in filenames', () => {
    assert.strictEqual(getFn()('..hidden'), '..hidden')
  })

  it('rejects ".." and "..." as all-trailing-dots filenames', () => {
    // Both are all dots -> trailing strip produces empty -> fallback 'unnamed'
    const s = getFn()
    assert.strictEqual(s('..'), 'unnamed')
    assert.strictEqual(s('...'), 'unnamed')
  })

  it('preserves leading dot with extension', () => {
    const s = getFn()
    assert.strictEqual(s('.env.production'), '.env.production')
    assert.strictEqual(s('.env.backup'), '.env.backup')
    assert.strictEqual(s('.npmrc'), '.npmrc')
  })

  it('strips trailing dots and spaces', () => {
    const s = getFn()
    assert.strictEqual(s('file...'), 'file')
    assert.strictEqual(s('file.'), 'file')
    assert.strictEqual(s('file   '), 'file')
    assert.strictEqual(s('file.   '), 'file')
  })

  it('strips leading spaces (not dots)', () => {
    const s = getFn()
    assert.strictEqual(s('  file.txt'), 'file.txt')
    assert.strictEqual(s('  .env'), '.env')
    assert.strictEqual(s('  normal'), 'normal')
  })

  it('handles combined leading space + trailing dots', () => {
    const s = getFn()
    assert.strictEqual(s('  file...  '), 'file')
    assert.strictEqual(s('  .env.  '), '.env')
  })

  it('replaces illegal characters with underscore', () => {
    const s = getFn()
    assert.strictEqual(s('file<name>.txt'), 'file_name_.txt')
    assert.strictEqual(s('a:b.txt'), 'a_b.txt')
    assert.strictEqual(s('file?.txt'), 'file_.txt')
    assert.strictEqual(s('a|b.txt'), 'a_b.txt')
  })

  it('handles reserved Windows device names', () => {
    const s = getFn()
    assert.strictEqual(s('CON'), 'CON_')
    assert.strictEqual(s('PRN'), 'PRN_')
    assert.strictEqual(s('AUX'), 'AUX_')
    assert.strictEqual(s('NUL'), 'NUL_')
    assert.strictEqual(s('COM1'), 'COM1_')
    assert.strictEqual(s('LPT9'), 'LPT9_')
    assert.strictEqual(s('con.txt'), '_con.txt')
    assert.strictEqual(s('NUL .txt'), '_NUL .txt')
    assert.strictEqual(s('LPT²'), 'LPT²_')
    assert.strictEqual(s('COM³.txt'), '_COM³.txt')
    assert.strictEqual(s('CON.' + 'a'.repeat(247) + '.txt'), '_CON.' + 'a'.repeat(246) + '.txt')
  })

  it('escapes device names exposed by trimming or shortening the stem', () => {
    const s = getFn()
    assert.strictEqual(s('CON' + ' '.repeat(250) + '中'), 'CON_')
    assert.strictEqual(s('conin$' + ' '.repeat(248) + '中'), 'conin$_')
    assert.strictEqual(s('CONOUT$' + ' '.repeat(247) + '中'), 'CONOUT$_')
    assert.strictEqual(s('CONOUT$.txt'), 'CONOUT$.txt')
    const name = 'AUXx.' + 'é'.repeat(125) + 'x'
    const out = s(name)
    assert.equal(out, '_AU.' + 'é'.repeat(125) + 'x')
    assert.equal(Buffer.byteLength(out), 255)
    assert.equal(s(out), out)
    assert.equal(s('COM¹x.' + 'y'.repeat(249)), '_COM.' + 'y'.repeat(249))
  })

  it('truncates the whole name when the extension alone exceeds the limit', () => {
    const s = getFn()
    assert.equal(s('a.' + '😀'.repeat(80)), 'a.' + '😀'.repeat(63))
    assert.equal(s('a'.repeat(254) + '.' + '中'.repeat(100)), 'a'.repeat(254))
  })

  it('does not touch normal filenames', () => {
    const s = getFn()
    assert.strictEqual(s('hello.txt'), 'hello.txt')
    assert.strictEqual(s('document.pdf'), 'document.pdf')
    assert.strictEqual(s('README.md'), 'README.md')
    assert.strictEqual(s('index.html'), 'index.html')
  })

  it('returns "unnamed" for empty/invalid input', () => {
    const s = getFn()
    assert.strictEqual(s(''), 'unnamed')
    assert.strictEqual(s(null), 'unnamed')
    assert.strictEqual(s(undefined), 'unnamed')
    assert.strictEqual(s(123), 'unnamed')
  })

  it('strips control characters', () => {
    const s = getFn()
    assert.strictEqual(s('file\x00.txt'), 'file_.txt')
    assert.strictEqual(s('test\x01file.txt'), 'test_file.txt')
    // Tab (0x09) is a control char, replaced before space strip
    assert.strictEqual(s('\tfile.txt'), '_file.txt')
  })

  it('replaces asterisk, illegal on Windows', () => {
    assert.strictEqual(getFn()('a*b.txt'), 'a_b.txt')
  })

  it('limits the result to 255 UTF-8 bytes, preserving the extension', () => {
    const s = getFn()
    const out = s('é'.repeat(200) + '.txt')
    assert.ok(Buffer.byteLength(out) <= 255, `byte length ${Buffer.byteLength(out)}`)
    assert.ok(out.endsWith('.txt'))
    // 2-byte chars: (255 - 4) / 2 = 125 of them fit before the extension
    assert.strictEqual(out, 'é'.repeat(125) + '.txt')
  })

  it('never splits a surrogate pair when truncating', () => {
    const out = getFn()('😀'.repeat(200))
    assert.ok(Buffer.byteLength(out) <= 255)
    assert.strictEqual(out, '😀'.repeat(63))
  })

  // Path containment (CWE-22) depends on these: `resolve(dir, s(name))` can only
  // stay inside `dir` because the output never carries a separator and is never
  // a bare dot component. See src/client/common/safe-join.js.
  it('removes path separators, so a traversal name cannot escape a directory', () => {
    const s = getFn()
    assert.strictEqual(s('../../outside.txt'), '.._.._outside.txt')
    assert.strictEqual(s('..\\..\\outside.txt'), '.._.._outside.txt')
    assert.strictEqual(s('/tmp/abs.sh'), '_tmp_abs.sh')
    assert.strictEqual(s('a/b'), 'a_b')
    assert.strictEqual(s('a\\b'), 'a_b')
  })

  it('never returns a bare "." or ".." path component', () => {
    const s = getFn()
    assert.strictEqual(s('.'), 'unnamed')
    assert.strictEqual(s('..'), 'unnamed')
    assert.strictEqual(s('...'), 'unnamed')
    assert.strictEqual(s('  ..  '), 'unnamed')
  })

  it('output never contains a path separator, for hostile input', () => {
    const s = getFn()
    const hostile = [
      '../../etc/cron.d/evil',
      '..\\..\\win\\evil.dll',
      '/etc/passwd',
      'C:\\Users\\x\\.ssh\\authorized_keys',
      '\\\\server\\share\\evil',
      'a/../../b',
      '\x00/../x',
      'x'.repeat(300) + '/../../y'
    ]
    for (const name of hostile) {
      assert.ok(!/[/\\]/.test(s(name)), `sanitizeFilename(${JSON.stringify(name)}) kept a separator`)
    }
  })
}

describe('sanitizeFilename', () => {
  // Client-side (ESM) — used by SFTP drop, session.jsx — loaded async
  let sanitizeClient
  before(async () => {
    const mod = await import('../../../src/client/common/sanitize-filename.js')
    sanitizeClient = mod.default
  })

  describe('server (CJS) — zmodem/xmodem/trzsz', () => {
    runTests(() => sanitizeApp)
  })

  describe('client (ESM) — SFTP drop/session.jsx', () => {
    runTests(() => sanitizeClient)
  })
})
