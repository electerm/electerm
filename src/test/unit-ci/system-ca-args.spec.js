process.env.NODE_ENV = 'development'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { promisify } = require('node:util')
const { join } = require('path')

const getSystemCAs = require('../../app/lib/system-ca')

const {
  buildMacArgs, buildWinArgs, WIN_CA_SCRIPT
} = getSystemCAs

// The system CA dump is what makes sync (and every other outbound https call in
// the server child process) trust an internal / self-signed CA, via
// NODE_EXTRA_CA_CERTS in child-process.js. It used to be collected by handing
// a concatenated command line to exec(), so a home directory containing a space
// cut the login keychain path in half, `security` failed, and the loader
// returned '' without saying anything: users who had correctly installed their
// CA into the OS store still got "unable to get local issuer certificate".
//
// Both loaders now use execFile with an argv array, so no path is ever parsed
// by a shell. These tests pin the argv shape.
const homes = [
  '/Users/zx',
  '/Users/john doe',
  "/Users/o'brien",
  '/Users/a&calc',
  '/Users/a"b',
  '/Users/$(id)'
]

const decode = (arg) => Buffer.from(arg, 'base64').toString('utf16le')

describe('buildMacArgs', () => {
  test('passes the login keychain as one argv entry, joined not concatenated', () => {
    const args = buildMacArgs('/Users/zx')
    assert.deepEqual(args.slice(0, 3), ['find-certificate', '-a', '-p'])
    assert.equal(
      args[args.length - 1],
      join('/Users/zx', 'Library/Keychains/login.keychain-db')
    )
    assert.equal(args.length, 6)
  })

  test('a home directory with a space stays a single argument', () => {
    const args = buildMacArgs('/Users/john doe')
    assert.equal(
      args[args.length - 1],
      join('/Users/john doe', 'Library/Keychains/login.keychain-db')
    )
    assert.ok(
      args.filter(a => a.includes('john doe')).length === 1,
      'the path must not be split across argv entries'
    )
  })

  test('every home directory reaches security byte for byte, one argv entry', () => {
    // No escaping is applied or needed: argv is not a shell command line, so a
    // quote or `&` in the name is just a character. What used to break was the
    // concatenation, so pin that the shape never changes and nothing is lost.
    for (const home of homes) {
      const args = buildMacArgs(home)
      assert.equal(args.length, 6, `argv shape changed for ${home}`)
      assert.equal(
        args[args.length - 1],
        join(home, 'Library/Keychains/login.keychain-db'),
        `path mangled for ${home}`
      )
    }
  })

  test('covers the system root keychain and the system keychain', () => {
    const args = buildMacArgs('/Users/zx')
    assert.ok(args.includes('/System/Library/Keychains/SystemRootCertificates.keychain'))
    assert.ok(args.includes('/Library/Keychains/System.keychain'))
  })
})

describe('buildWinArgs', () => {
  test('delivers the script as a single base64 argv entry', () => {
    const args = buildWinArgs()
    assert.deepEqual(
      args.slice(0, 4),
      ['-NoLogo', '-NonInteractive', '-NoProfile', '-EncodedCommand']
    )
    assert.equal(args.length, 5)
    assert.equal(decode(args[4]), WIN_CA_SCRIPT)
  })

  test('no argv entry carries a quote or cmd.exe metacharacter', () => {
    for (const arg of buildWinArgs()) {
      assert.doesNotMatch(arg, /["'`$&|<>^%]/)
    }
  })

  test('dumps the machine and user root/intermediate stores', () => {
    const stores = [
      'Cert:\\LocalMachine\\Root',
      'Cert:\\LocalMachine\\CA',
      'Cert:\\CurrentUser\\Root',
      'Cert:\\CurrentUser\\CA'
    ]
    for (const s of stores) {
      assert.ok(WIN_CA_SCRIPT.includes(s), `missing store ${s}`)
    }
    assert.ok(WIN_CA_SCRIPT.includes('-----BEGIN CERTIFICATE-----'))
  })
})

describe('asynchronous system CA export', () => {
  // Each load gets a fresh certificate cache. Do not expose the real
  // child_process module, even if a synchronous export is reintroduced.
  function setup (t, platform) {
    const pending = Promise.withResolvers()
    const run = t.mock.fn(() => pending.promise)
    const execFile = Object.assign(t.mock.fn(), { [promisify.custom]: run })
    const file = require.resolve('../../app/lib/system-ca')
    const loader = new Module(file)
    loader.require = id => {
      if (id === 'child_process' || id === 'node:child_process') return { execFile }
      if (id === 'os' || id === 'node:os') return { platform: () => platform, homedir: () => '/Users/john doe' }
      return require(id)
    }
    loader.load(file)
    return { getCAs: loader.exports, run, pending }
  }

  for (const [platform, command, args] of [
    ['darwin', 'security', buildMacArgs('/Users/john doe')],
    ['win32', 'powershell.exe', buildWinArgs()]
  ]) {
    test(`${platform} startup and backend share one pending export and its result`, async t => {
      const { getCAs, run, pending } = setup(t, platform)
      const startup = getCAs()
      const backend = getCAs()
      assert.ok(startup instanceof Promise)
      assert.equal(backend, startup)
      assert.equal(run.mock.callCount(), 1)
      const [exe, argv, options] = run.mock.calls[0].arguments
      assert.equal(exe, command)
      assert.deepEqual(argv, args)
      assert.equal(options.timeout, 10000)
      assert.equal(options.encoding, 'utf8')
      pending.resolve({ stdout: 'test roots\n' })
      assert.equal(await backend, 'test roots\n')
      assert.equal(await getCAs(), 'test roots\n')
      assert.equal(run.mock.callCount(), 1)
    })
  }

  test('an export failure lets all waiting callers continue without extra roots', async t => {
    const { getCAs, run, pending } = setup(t, 'darwin')
    const startup = getCAs()
    const backend = getCAs()
    pending.reject(new Error('export timed out'))
    assert.deepEqual(await Promise.all([startup, backend]), ['', ''])
    assert.equal(await getCAs(), '')
    assert.equal(run.mock.callCount(), 1)
  })
})

describe('needsExport', () => {
  const { needsExport } = require('../../app/server/child-process')
  for (const [platform, nodeVersion, expected] of [
    ['win32', '16.17.1', true],
    ['win32', '22.18.0', true],
    ['win32', '22.19.0', false],
    ['win32', '23.11.1', true],
    ['win32', '24.5.0', true],
    ['win32', '24.6.0', false],
    ['win32', '24.22.3', false],
    ['win32', '25.0.0', false],
    ['darwin', '24.22.3', true],
    ['linux', '24.22.3', true]
  ]) {
    test(`${platform} on Node ${nodeVersion}`, () => {
      assert.equal(needsExport({ platform, nodeVersion }), expected)
    })
  }
})

describe('backend and local shell environments', () => {
  const { serverEnv } = require('../../app/server/child-process')
  const { localShellEnv } = require('../../app/server/session-local')

  test('formats native locales for a UTF-8 shell', () => {
    assert.equal(serverEnv({}, {}, 'en-US@posix').LANG, 'C.UTF-8')
    assert.equal(serverEnv({}, { LC_MESSAGES: 'ca_ES@valencia' }, 'ca-ES@valencia').LANG, 'ca_ES.UTF-8@valencia')
    assert.equal(serverEnv({}, { LANG: 'C' }, 'en-US@posix').LANG, 'C')
  })

  for (const value of [undefined, '', '0', '1']) {
    test(`restores NODE_USE_SYSTEM_CA=${value} in the shell`, () => {
      const incoming = value === undefined ? {} : { NODE_USE_SYSTEM_CA: value }
      const backend = serverEnv({}, incoming, 'en-US')
      const shell = localShellEnv(backend)
      assert.equal(backend.NODE_USE_SYSTEM_CA, '1')
      assert.equal(shell.NODE_USE_SYSTEM_CA, value)
      assert.equal(Object.hasOwn(shell, 'NODE_USE_SYSTEM_CA'), value !== undefined)
      assert.ok(!Object.hasOwn(shell, 'ELECTERM_SHELL_USE_SYSTEM_CA'))
    })
  }

  for (const [incoming, expected] of [[{}, 'en_US.UTF-8'], [{ LANG: 'C' }, 'C'], [{ LANG: '' }, '']]) {
    test(`preserves LANG=${incoming.LANG} through the fork`, () => {
      assert.equal(localShellEnv(serverEnv({}, incoming, 'en-US')).LANG, expected)
    })
  }
})
