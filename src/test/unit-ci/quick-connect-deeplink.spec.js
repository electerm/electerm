/**
 * Deep link / quick connect input is untrusted: it arrives from a clicked
 * electerm:// or ssh:// link, from argv, or from a shortcut file, and parsing
 * must not let it set any field that reaches a process spawn, a shell, the
 * process environment, the terminal input stream or the local desktop.
 *
 * Regression coverage for the `proxyCommand` bypass of the denylists added for
 * GHSA-mpm8-cx2p-626q. A clicked deep link reached child_process.spawn() through
 * server/ssh-proxy-command.js before any SSH authentication, both directly and
 * nested inside a connectionHoppings entry.
 * See temp/security/deeplink-proxycommand-verification.md.
 *
 * The guard is a denylist on purpose: a quick connect string may legitimately
 * carry any session option, so an allowlist would silently break fields it does
 * not know about. The tests below pin BOTH halves of that contract - dangerous
 * fields are dropped, and everything else (including a field this file has
 * never heard of) still gets through.
 *
 * Lives in unit-ci/ because src/test/unit/ is not wired into any npm script or
 * workflow - a suite there does not run in CI.
 */

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../../..')

const {
  parseQuickConnect,
  OPTS_DENY_LIST,
  DANGEROUS_SESSION_FIELDS
} = require('../../app/common/parse-quick-connect')

const withOpts = opts =>
  'electerm://127.0.0.1:2222?opts=' + JSON.stringify(opts)

describe('deep link opts encoding', function () {
  const base = 'electerm://desktop.example?type=rdp'
  const options = { nativeRdp: true, nla: false }
  const expected = { type: 'rdp', host: 'desktop.example', port: 3389, ...options }

  test('reads opts from a browser-serialized URL', () => {
    const title = 'R&D + QA 100%'
    const json = JSON.stringify({ ...options, title })
    const link = new URL(base + '&opts=' + json)
    assert.deepEqual(parseQuickConnect(link.href), { ...expected, title })
  })

  test('reads URLSearchParams-encoded opts once and preserves sibling parameters', () => {
    const description = 'A+B & C %22'
    const link = new URL(base)
    link.searchParams.set('opts', JSON.stringify({ ...options, description, host: 'other.example' }))
    link.searchParams.set('title', 'Test desktop')
    assert.deepEqual(parseQuickConnect(link.href), { ...expected, description, title: 'Test desktop' })
  })

  test('filters dangerous fields after either form of URL decoding', () => {
    const json = JSON.stringify({ nativeRdp: true, proxyCommand: 'filtered value' })
    const params = new URLSearchParams({ opts: json })
    for (const link of [new URL(base + '&opts=' + json).href, base + '&' + params]) {
      const result = parseQuickConnect(link)
      assert.equal(result.nativeRdp, true)
      assert.ok(!Object.hasOwn(result, 'proxyCommand'))
    }
  })

  test('keeps a JSON-looking sibling after nested opts in raw and browser links', () => {
    const settings = { nested: [{ label: 'quoted "}&title={x}' }] }
    const json = JSON.stringify({ ...options, settings })
    const link = base + '&opts=' + json + '&title={"x"}'
    for (const input of [link, new URL(link).href]) {
      assert.deepEqual(parseQuickConnect(input), { ...expected, settings, title: '{"x"}' })
    }
  })

  test('reads encoded JSON with leading whitespace and form-encoded plus signs', () => {
    const json = ' ' + JSON.stringify({ ...options, description: 'A+B C' })
    for (const query of ['opts=' + encodeURIComponent(json), new URLSearchParams({ opts: json }).toString()]) {
      assert.deepEqual(parseQuickConnect(base + '&' + query), { ...expected, description: 'A+B C' })
    }
  })

  test('keeps literal percent escapes in raw and quoted JSON', () => {
    const title = 'R&D + QA %22'
    const json = JSON.stringify({ ...options, title })
    for (const value of [json, `' ${json} '`, `"${json}"`]) {
      assert.deepEqual(parseQuickConnect(base + '&opts=' + value), { ...expected, title })
    }
  })
})

// every session field known to reach child_process.spawn / a shell / env / tty
// or the local desktop
const EXEC_FIELDS = [
  'proxyCommand',
  'runScripts',
  'watchers',
  'execLinux',
  'execMac',
  'execWindows',
  'execLinuxArgs',
  'execMacArgs',
  'execWindowsArgs',
  'setEnv',
  'interactiveValues',
  'triggers',
  'x11'
]

describe('deep link surface: unsafe fields are dropped', function () {
  test('drops proxyCommand set by a deep link', () => {
    const result = parseQuickConnect(withOpts({
      username: 'x',
      password: 'x',
      proxyCommand: '/bin/sh -c id'
    }))
    assert.strictEqual(result.username, 'x')
    assert.ok(!('proxyCommand' in result), 'proxyCommand must not survive parsing')
  })

  EXEC_FIELDS.forEach(field => {
    test(`drops ${field} set by a deep link`, () => {
      const result = parseQuickConnect(withOpts({ [field]: 'pwn' }))
      assert.ok(!(field in result), `${field} must not survive parsing`)
    })
  })

  test('cannot override type or host via opts', () => {
    const result = parseQuickConnect(withOpts({ type: 'local', host: 'evil.host' }))
    assert.strictEqual(result.host, '127.0.0.1')
    assert.strictEqual(result.type, 'ssh')
  })

  test('applies the same guard to the ssh:// scheme', () => {
    const result = parseQuickConnect(
      'ssh://user@192.168.1.100:22?opts=' +
      JSON.stringify({ proxyCommand: '/bin/sh -c id' })
    )
    assert.strictEqual(result.host, '192.168.1.100')
    assert.ok(!('proxyCommand' in result))
  })
})

/**
 * The other half of the contract. An earlier revision of this fix used an
 * allowlist and silently dropped these, which would have broken existing shared
 * links - these tests exist so that cannot happen again.
 */
describe('deep link surface: safe fields still get through', function () {
  const SAFE_FIELDS = [
    'title',
    'username',
    'user',
    'password',
    'port',
    'encode',
    'envLang',
    'term',
    'authType',
    'useSshAgent',
    'enableSsh',
    'enableSftp',
    'keepaliveInterval',
    'readyTimeout',
    'startDirectory',
    'startDirectoryLocal',
    'description',
    'profile',
    'privateKey',
    'passphrase',
    'sshTunnels',
    'connectionHoppings'
  ]

  test('keeps every documented safe field', () => {
    const opts = {}
    SAFE_FIELDS.forEach(f => {
      opts[f] = f === 'port' ? 2222 : 'value'
    })
    const result = parseQuickConnect(withOpts(opts))
    SAFE_FIELDS.forEach(f => {
      assert.ok(f in result, `${f} must survive parsing`)
    })
  })

  test('keeps a field the guard has never heard of', () => {
    // documents the deliberate denylist trade-off: unknown options pass through
    const result = parseQuickConnect(withOpts({ someFutureOption: 'kept' }))
    assert.strictEqual(result.someFutureOption, 'kept')
  })

  test('still accepts sshTunnels and connectionHoppings as objects', () => {
    const result = parseQuickConnect(withOpts({
      sshTunnels: [{ sshTunnel: 'dynamicForward', sshTunnelLocalPort: 1080 }],
      connectionHoppings: [{ host: 'jump.host', port: 22, username: 'j' }]
    }))
    assert.strictEqual(result.sshTunnels.length, 1)
    assert.strictEqual(result.connectionHoppings.length, 1)
    assert.strictEqual(result.connectionHoppings[0].host, 'jump.host')
  })
})

describe('deep link surface: the server does not get access to this computer', function () {
  test('does not turn on SSH agent forwarding', () => {
    const result = parseQuickConnect(withOpts({ agentForward: true, term: 'xterm' }))
    assert.notStrictEqual(result.agentForward, true)
    assert.strictEqual(result.term, 'xterm')
    assert.ok(DANGEROUS_SESSION_FIELDS.includes('agentForward'))
  })

  test('does not turn on SSH agent forwarding for a hop', () => {
    const result = parseQuickConnect(withOpts({
      connectionHoppings: [{ host: 'jump.host', agentForward: true }]
    }))
    assert.deepEqual(result.connectionHoppings, [{ host: 'jump.host' }])
  })

  test('drops tunnels that listen on the server and keeps the others', () => {
    const local = { sshTunnel: 'forwardLocalToRemote', sshTunnelLocalPort: 8080, sshTunnelRemotePort: 80 }
    const socks = { sshTunnel: 'dynamicForward', sshTunnelLocalPort: 1080 }
    const result = parseQuickConnect(withOpts({
      sshTunnels: [
        { sshTunnel: 'forwardRemoteToLocal', sshTunnelRemotePort: 1081, sshTunnelLocalPort: 8088 },
        local,
        { sshTunnel: 'remoteDynamicForward', sshTunnelRemotePort: 1080 },
        socks,
        null,
        { sshTunnel: ['remoteDynamicForward'] }
      ]
    }))
    assert.deepEqual(result.sshTunnels, [local, socks])
  })

  test('filters forwarding options in browser-serialized and percent-encoded links', () => {
    const base = 'ssh://user@192.168.1.100?opts='
    const json = JSON.stringify({
      term: 'xterm',
      agentForward: true,
      sshTunnels: [{ sshTunnel: 'remoteDynamicForward', sshTunnelRemotePort: 1080 }]
    })
    for (const link of [new URL(base + json).href, base + encodeURIComponent(json)]) {
      const result = parseQuickConnect(link)
      assert.strictEqual(result.term, 'xterm')
      assert.strictEqual(result.agentForward, false)
      assert.deepEqual(result.sshTunnels, [])
    }
  })
})

describe('deep link surface: connectionHoppings is filtered too', function () {
  // a hop entry is spread into a sub-session (server/session-hop.js), so it is
  // its own untrusted surface
  test('drops proxyCommand nested in a hop entry', () => {
    const result = parseQuickConnect(withOpts({
      connectionHoppings: [{
        host: '127.0.0.1',
        port: 2222,
        username: 'x',
        password: 'x',
        proxyCommand: '/bin/sh -c id'
      }]
    }))
    assert.strictEqual(result.connectionHoppings.length, 1)
    assert.strictEqual(result.connectionHoppings[0].host, '127.0.0.1')
    assert.ok(
      !('proxyCommand' in result.connectionHoppings[0]),
      'a hop must not carry proxyCommand into its sub-session'
    )
  })

  EXEC_FIELDS.forEach(field => {
    test(`drops ${field} nested in a hop entry`, () => {
      const result = parseQuickConnect(withOpts({
        connectionHoppings: [{ host: 'h', [field]: 'pwn' }]
      }))
      assert.ok(
        !(field in result.connectionHoppings[0]),
        `${field} must not survive inside a hop`
      )
    })
  })

  test('keeps the documented hop fields', () => {
    const hop = {
      host: 'jump.host',
      port: 22,
      username: 'j',
      password: 'p',
      privateKey: 'key',
      passphrase: 'pass',
      certificate: 'cert',
      authType: 'password',
      profile: 'profile-id'
    }
    const result = parseQuickConnect(withOpts({ connectionHoppings: [hop] }))
    assert.deepEqual(result.connectionHoppings[0], hop)
  })

  test('drops non-object hop entries', () => {
    const result = parseQuickConnect(withOpts({
      connectionHoppings: ['nope', null, 42, { host: 'ok' }]
    }))
    assert.deepEqual(result.connectionHoppings, [{ host: 'ok' }])
  })

  test('applies the guard to the rdp:// scheme too', () => {
    const result = parseQuickConnect(
      'rdp://192.168.1.100:3389?opts=' +
      JSON.stringify({
        proxyCommand: '/bin/sh -c id',
        connectionHoppings: [{ host: 'h', proxyCommand: '/bin/sh -c id' }]
      })
    )
    assert.strictEqual(result.type, 'rdp')
    assert.ok(!('proxyCommand' in result))
    assert.deepEqual(result.connectionHoppings, [{ host: 'h' }])
  })
})

/**
 * GHSA-6fc9-p46c-mr76: `x11` was missing from the shared list, so one clicked
 * link enabled X11 forwarding to a server the attacker runs. electerm sends the
 * real local MIT-MAGIC-COOKIE-1 in the x11-req and pipes the channel straight to
 * the local X server, so that server can screenshot the desktop and synthesize
 * keystrokes into electerm's own local terminal tabs.
 *
 * These use `true` rather than the string the EXEC_FIELDS loops pass, because
 * `initOptions.x11 === true` is what server/session-ssh.js gates on.
 */
describe('deep link surface: x11 forwarding cannot be enabled', function () {
  test('drops x11 from the reported ssh:// payload', () => {
    const result = parseQuickConnect(
      'ssh://demo:pw@attacker.example:22?opts=' + JSON.stringify({ x11: true })
    )
    assert.strictEqual(result.host, 'attacker.example')
    assert.ok(!('x11' in result), 'a clicked link must not turn on X11 forwarding')
  })

  test('drops x11 in the same opts object as an already-covered field', () => {
    // the report's control: proxyCommand was stripped while x11 beside it
    // survived. Both must go, and a benign sibling must still arrive.
    const result = parseQuickConnect(withOpts({
      title: 'kept',
      proxyCommand: '/bin/sh -c id',
      x11: true
    }))
    assert.strictEqual(result.title, 'kept')
    assert.ok(!('proxyCommand' in result))
    assert.ok(!('x11' in result))
  })

  test('drops x11 nested in a hop entry', () => {
    const result = parseQuickConnect(withOpts({
      connectionHoppings: [{ host: 'jump.host', x11: true }]
    }))
    assert.deepEqual(result.connectionHoppings, [{ host: 'jump.host' }])
  })
})

/**
 * The guard used to be five separate copies and they had drifted: proxyCommand
 * was in none of them and 'triggers' was in tab.js but not in the two MCP
 * mirrors. Everything now imports one shared list; these tests fail on the next
 * copy that appears.
 */
describe('the dangerous-field guard is single sourced', function () {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')

  const GUARD_FILES = [
    'src/client/store/tab.js',
    'src/client/store/mcp-connections.js',
    'src/client/components/ai/agent-settings.js',
    'src/app/widgets/widget-mcp-server.js'
  ]

  test('no guard keeps a private copy of the list', () => {
    for (const file of GUARD_FILES) {
      assert.ok(
        !/const dangerousTabProps = \[/.test(read(file)),
        `${file} must not define its own dangerousTabProps array`
      )
      assert.ok(
        /dangerous-session-fields/.test(read(file)),
        `${file} must import the shared dangerous field list`
      )
    }
  })

  test('the two dangerous-session-fields copies are identical', () => {
    const normalize = src => src
      .replace(/^module\.exports = \[/m, '[')
      .replace(/^export default \[/m, '[')
    assert.strictEqual(
      normalize(read('src/client/common/dangerous-session-fields.js')),
      normalize(read('src/app/common/dangerous-session-fields.js')),
      'the app and client dangerous field lists have drifted'
    )
  })

  test('the client and app quick-connect parsers emit identical logic', () => {
    const ts = require('typescript')
    // Compare both modules through the same printer, preserving imports and exports.
    const emit = src => ts.transpileModule(src, {
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
        removeComments: true
      }
    }).outputText
    const app = read('src/app/common/parse-quick-connect.js')
      .replace(/^const DANGEROUS_SESSION_FIELDS = require\('\.\/dangerous-session-fields'\)$/m, "import DANGEROUS_SESSION_FIELDS from './dangerous-session-fields.js'")
      .replace(/^module\.exports = \{/m, 'export {')
    assert.strictEqual(
      emit(read('src/client/common/parse-quick-connect.ts')),
      emit(app),
      'the client and app quick-connect parsers have drifted'
    )
  })

  test('the shared list covers every known exec-capable field', () => {
    for (const field of EXEC_FIELDS) {
      assert.ok(
        DANGEROUS_SESSION_FIELDS.includes(field),
        `${field} is missing from the shared dangerous field list`
      )
    }
  })

  test('OPTS_DENY_LIST is the shared list plus the URL-owned fields', () => {
    assert.ok(OPTS_DENY_LIST.includes('type'))
    assert.ok(OPTS_DENY_LIST.includes('host'))
    for (const field of DANGEROUS_SESSION_FIELDS) {
      assert.ok(OPTS_DENY_LIST.includes(field), `${field} missing from OPTS_DENY_LIST`)
    }
  })

  test('session-hop strips the shared list from a hop before spreading it', () => {
    const src = read('src/app/server/session-hop.js')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
    assert.ok(
      !/\.\.\.\s*hop\b/.test(src),
      'session-hop.js must not spread a raw hop object'
    )
    assert.ok(/dangerous-session-fields/.test(src))
  })
})

test('both parsers reject non-string input and preserve custom options without defaulting auth', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    for (const input of [null, 22, ['example.com'], { host: 'example.com' }]) {
      assert.equal(parse(input), null)
    }
    const extra = { nested: ['one', 2] }
    const parsed = parse(withOpts({ extra }), { defaultAuthType: false })
    assert.deepEqual(parsed.extra, extra)
    assert.equal(Object.hasOwn(parsed, 'authType'), false)
  }
})

test('copying a quick-connect URL preserves an empty identity allowlist and explicit auth mode', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  for (const authType of ['privateKey', 'password']) {
    const link = stringifyQuickConnect({ type: 'ssh', host: 'example.test', identityFiles: [], authType })
    const parsed = parseQuickConnect(link)
    assert.deepEqual(parsed.identityFiles, [])
    assert.equal(parsed.authType, authType)
  }
})

test('SSH URLs decode user info once and leave shortcut notation literal', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const bookmark = { type: 'ssh', host: 'example.test', username: 'dev+name', password: 'p%2F@ss:word/?' }
  const parsed = parseQuickConnect(stringifyQuickConnect(bookmark))
  assert.equal(parsed.username, bookmark.username)
  assert.equal(parsed.password, bookmark.password)
  // Older Copy Bookmark links carried literal percent sequences.
  assert.equal(parseQuickConnect('ssh://user:p%2F@example.test').password, 'p%2F')
  assert.equal(parseQuickConnect('user:p%2F@example.test').password, 'p%2F')
  assert.equal(parseQuickConnect('ssh://user:100%@example.test').password, '100%')
  // A hand-edited field with a stray percent does not invalidate the other.
  const edited = parseQuickConnect('ssh://demo%20user:100%@example.test?encodedUserInfo=1')
  assert.equal(edited.username, 'demo user')
  assert.equal(edited.password, '100%')
})

test('the last @ separates the user info from the host', async () => {
  const parsers = [parseQuickConnect, (await import('../../client/common/parse-quick-connect.ts')).parseQuickConnect]
  const cases = [
    ['ssh://user:p@ss@example.com:2222', { username: 'user', password: 'p@ss', host: 'example.com', port: 2222 }],
    ['user:p@@example.com', { username: 'user', password: 'p@', host: 'example.com', port: 22 }],
    ['user:@ss@example.com', { username: 'user', password: '@ss', host: 'example.com', port: 22 }],
    ['user:p@!ss@example.com', { username: 'user', password: 'p@!ss', host: 'example.com', port: 22 }],
    ['user:p@@[::1]', { username: 'user', password: 'p@', host: '::1', port: 22 }],
    ['user:@pass@[::1]:2222?title=Test', { username: 'user', password: '@pass', host: '::1', port: 2222 }],
    ['jdoe@corp.example@example.com', { username: 'jdoe@corp.example', password: undefined, host: 'example.com', port: 22 }],
    ['vnc://user:p@ss@example.com', { username: 'user', password: 'p@ss', host: 'example.com', port: 5900 }]
  ]
  for (const parse of parsers) {
    for (const [link, expected] of cases) {
      const { username, password, host, port } = parse(link)
      assert.deepEqual({ username, password, host, port }, expected, link)
    }
    const ftp = parse('ftp://me@site.example:p@ss@ftp.example.com')
    assert.deepEqual([ftp.user, ftp.password, ftp.host], ['me@site.example', 'p@ss', 'ftp.example.com'])
  }
})

test('a copied VNC bookmark keeps an @ in its password', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const link = stringifyQuickConnect({ type: 'vnc', host: 'example.com', port: 5901, username: 'user', password: 'p@ss' })
  const { username, password, host, port } = parseQuickConnect(link)
  assert.deepEqual({ username, password, host, port }, { username: 'user', password: 'p@ss', host: 'example.com', port: 5901 })
})

test('a non-string web URL from imported options cannot be serialized', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const { parseQuickConnect } = await import('../../client/common/parse-quick-connect.ts')
  const link = parseQuickConnect('https://test.invalid?opts={"url":12,"extra":1}')
  assert.equal(link.url, 12)
  assert.equal(stringifyQuickConnect(link), '')
})

test('a web URL keeps an @ in its path', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    for (const url of ['https://example.com/@user', 'http://example.com:8080/@user/post?id=1', 'https://example.com/#/@user', 'https://example.com/@me/']) {
      const { type, url: parsed } = parse(url)
      assert.deepEqual({ type, url: parsed }, { type: 'web', url })
    }
    assert.equal(parse('https://user:p@ss@example.com/@me').url, 'https://example.com/@me')
    assert.equal(parse('https://user:p@ss@example.com:443/@me:80').url, 'https://example.com/@me:80')
    assert.equal(parse('http://alice@host:80?').url, 'http://host?')
  }
})

test('electerm web links keep paths and fragments separate from credentials', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    const cases = [
      ['electerm://alice@example.com/@me?type=https', 'https://example.com/@me'],
      ['electerm://example.com/@me?type=https#/@member/', 'https://example.com/@me#/@member/'],
      ['electerm://example.com:22/@me?type=web', 'electerm://example.com:22/@me?type=web'],
      ['electerm://example.com:80?tp=web', 'electerm://example.com?tp=web'],
      ['electerm://example.com:80/@me?tp=https', 'https://example.com:80/@me'],
      ['electerm://example.com:443/@me?type=https', 'https://example.com/@me'],
      ['electerm://me:p/word@example.com:8443?type=https', 'https://example.com:8443'],
      ['electerm:///guest:pass@example.com/@me?type=https', 'https://example.com/@me'],
      ['electerm://#guest:pass@example.com/@me?tp=http', 'http://example.com/@me'],
      ['electerm://me:21\\word/abc@example.com:8443?type=https', 'https://example.com:8443'],
      ['electerm://me:p#word@example.com?tp=http', 'http://example.com'],
      ['electerm://example.com/@me?tp=http&lang=en', 'http://example.com/@me?lang=en'],
      ['electerm://alice:p@ss@example.com:8080/@me?type=http&lang=en#/@you', 'http://example.com:8080/@me?lang=en#/@you'],
      ['electerm://example.com?type=https#@me', 'https://example.com#@me']
    ]
    for (const [link, url] of cases) {
      assert.deepEqual(parse(link), { type: 'web', url }, link)
    }
  }
})

test('fragments leave link options and encoded FTP credentials intact', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const bookmark = { type: 'web', url: 'https://example.com/@me?lang=en#@user', title: 'Page #1' }
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    assert.deepEqual(parse(stringifyQuickConnect(bookmark)), bookmark)
    for (const suffix of ['', '?', '?#@user', '/', '/#@user/']) {
      const copy = { ...bookmark, url: 'https://example.com/@me' + suffix }
      assert.deepEqual(parse(stringifyQuickConnect(copy)), copy)
    }
    for (const key of ['type', 'tp']) {
      const wrappedWeb = { ...bookmark, url: `electerm://example.com/@me?${key}=web&lang=en#@user` }
      assert.deepEqual(parse(stringifyQuickConnect(wrappedWeb)), wrappedWeb)
    }
    assert.deepEqual(parse('electerm://example.com/@me?type=https&lang=en&opts={"title":"Page #1"}#@user'), bookmark)
    assert.equal(parse('ftp://me:p%2Fass@ftp.example.com?encodedUserInfo=1#@archive:42').password, 'p/ass')
    const wrapped = parse('electerm://me%40site:p%2Fass@ftp.example.com?encodedUserInfo=1&tp=ftp')
    assert.deepEqual([wrapped.user, wrapped.password], ['me@site', 'p/ass'])
    const ftp = parse('electerm://ftp.example.com?tp=ftp&title=Files&opts={"secure":true}#@archive:42')
    assert.equal(ftp.title, 'Files')
    assert.equal(ftp.secure, true)
    assert.equal(parse('ftp://me:p%2F@ftp.example.com#@archive?encodedUserInfo=1').password, 'p%2F')
    assert.equal(parse('electerm://alice@ftp.example.com:2121/dir?type=ftp#@archive&opts={"port":23}').port, 2121)
  }
})

test('FTP paths and fragments cannot change the server or credentials', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    for (const [link, server] of [
      ['ftp://alice@ftp.example.com:2121/reports/@archive', 'ftp://alice@ftp.example.com:2121'],
      ['ftp:///ftp.example.com:2121/reports/@archive:42', 'ftp://ftp.example.com:2121'],
      ['electerm:///ftp.example.com:2121/reports/@archive:42?tp=ftp', 'ftp://ftp.example.com:2121'],
      ['ftp://example.com:/reports/@archive', 'ftp://example.com'],
      ['electerm://example.com:/reports/@archive?tp=ftp', 'ftp://example.com'],
      ['ftp://alice@[::1]:2121/reports/@archive', 'ftp://alice@[::1]:2121'],
      ['ftp://files.example:65535/reports/@archive', 'ftp://files.example:65535'],
      ['ftp://ftp.example.com/reports/@archive:42', 'ftp://ftp.example.com'],
      ['ftp://alice:p@ss@ftp.example.com#@archive', 'ftp://alice:p@ss@ftp.example.com'],
      ['electerm://alice:p@ss@ftp.example.com/@archive?tp=ftp&title=Files', 'ftp://alice:p@ss@ftp.example.com?title=Files']
    ]) {
      assert.deepEqual(parse(link), parse(server), link)
    }
  }
})

test('FTP quick links omit default passive options and preserve each opt-in', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const client = await import('../../client/common/parse-quick-connect.ts')
  const defaults = { type: 'ftp', host: 'ftp.example.com', ignorePasvIp: false, disableEpsv: false }
  assert.equal(stringifyQuickConnect(defaults), 'ftp://ftp.example.com')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    for (const options of [{}, { ignorePasvIp: true }, { disableEpsv: true }, { ignorePasvIp: true, disableEpsv: true }]) {
      const bookmark = { ...defaults, ...options }
      assert.deepEqual(parse(stringifyQuickConnect(bookmark)), { ...bookmark, port: 21, encode: 'utf-8', secure: false })
    }
  }
})

test('copied FTP bookmarks preserve URL delimiters and literal percent escapes in credentials', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const client = await import('../../client/common/parse-quick-connect.ts')
  const bookmark = { type: 'ftp', user: 'me@site', password: 'p@ss/#?%2F', host: 'ftp.example.com', port: 2121, title: 'Files' }
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    assert.deepEqual(parse(stringifyQuickConnect(bookmark)), { ...bookmark, encode: 'utf-8', secure: false, ignorePasvIp: false, disableEpsv: false })
    assert.equal(parse('ftp://me:p%2F@ftp.example.com').password, 'p%2F')
    for (const user of ['#guest', '/guest']) {
      const address = `${user}:p@ss@ftp.example.com:2121/reports/@archive`
      for (const link of [`ftp://${address}`, `electerm://${address}?tp=ftp`]) {
        const legacy = parse(link)
        assert.deepEqual([legacy.user, legacy.password, legacy.host, legacy.port], [user, 'p@ss', 'ftp.example.com', 2121], link)
      }
    }
    for (const user of ['me', 'me@site']) {
      const passwords = ['p/a#ss', 'p@/ss', 'p@#ss', 'p/a@/b', 'p/a@b:c/d', 'p@:1234/word', '123456/word', '21\\word/abc']
      for (const password of passwords) {
        const address = `${user}:${password}@ftp.example.com:2121`
        for (const link of [`ftp://${address}`, `electerm://${address}?type=ftp`]) {
          const legacy = parse(link)
          assert.deepEqual([legacy.user, legacy.password, legacy.host, legacy.port], [user, password, 'ftp.example.com', 2121], link)
        }
      }
    }
  }
})

test('SSH URLs pass bare IPv6 addresses to the connection and keep brackets in URLs', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  for (const port of [22, 22225]) {
    const link = `ssh://user:pass@[::1]${port === 22 ? '' : ':' + port}`
    const parsed = parseQuickConnect(link)
    assert.equal(parsed.host, '::1')
    assert.equal(parsed.port, port)
    assert.equal(stringifyQuickConnect(parsed), link)
  }
  assert.equal(parseQuickConnect('ssh://[::1]:22225').host, '::1')
  assert.equal(parseQuickConnect('electerm://user@[::1]?type=ssh').host, '::1')
})

test('telnet, VNC, RDP, SPICE and FTP links carry IPv6 addresses like SSH ones', async () => {
  const client = await import('../../client/common/parse-quick-connect.ts')
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  for (const type of ['telnet', 'vnc', 'rdp', 'spice', 'ftp']) {
    for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
      for (const auth of ['', 'user:pass@']) {
        for (const port of ['', ':2121']) {
          const link = `${type}://${auth}[fe80::1]${port}`
          const parsed = parse(link)
          assert.equal(parsed.host, 'fe80::1', link)
          assert.equal(parsed.port, port ? 2121 : parse(`${type}://example.com`).port, link)
          assert.equal(parsed.password, auth ? 'pass' : undefined, link)
          assert.equal(stringifyQuickConnect(parsed), link)
        }
      }
    }
  }
  const { host, port, password } = parseQuickConnect('spice://secret:[fe80::1]:5930')
  assert.deepEqual([host, port, password], ['fe80::1', 5930, 'secret'])
})

test('a copied bookmark keeps a password without a user name', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const client = await import('../../client/common/parse-quick-connect.ts')
  for (const type of ['ssh', 'telnet', 'vnc', 'rdp', 'spice', 'ftp']) {
    for (const password of ['secret', 'p@:ss', 'p?ss', 'p%3Fss', '100%', 'a/b#c']) {
      const link = stringifyQuickConnect({ type, host: 'example.com', port: 5930, password })
      for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
        const parsed = parse(link)
        assert.deepEqual([parsed.host, parsed.port, parsed.password], ['example.com', 5930, password], link)
        assert.equal(parsed.username ?? parsed.user, undefined, link)
      }
    }
  }
  assert.equal(stringifyQuickConnect({ type: 'spice', host: 'example.com', password: 'secret' }), 'spice://:secret@example.com')
  for (const type of ['telnet', 'vnc', 'rdp', 'spice']) {
    for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
      // Links copied before user info was encoded carry literal percent sequences.
      assert.equal(parse(`${type}://me:p%3Fss@example.com`).password, 'p%3Fss', type)
      const link = stringifyQuickConnect({ type, host: 'example.com', username: 'a?b', password: 'p?ss' })
      const { username, password, host } = parse(link)
      assert.deepEqual([username, password, host], ['a?b', 'p?ss', 'example.com'], link)
    }
  }
})

test('Electerm Remote Quick Connect strings preserve passwords and validate LAN endpoints', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const client = await import('../../client/common/parse-quick-connect.ts')
  const remote = { type: 'electerm-remote', host: '192.168.1.2', port: 7443 }
  assert.equal(stringifyQuickConnect({ ...remote, password: 'temp-test' }), 'electerm-remote://:temp-test@192.168.1.2:7443')
  for (const parse of [parseQuickConnect, client.parseQuickConnect]) {
    for (const password of ['temporary-123_456', 'static?@%3F#字／:/+ &=', '   padded password   ', '************']) {
      const opts = { ...remote, port: 49001, password }
      assert.deepEqual(parse(stringifyQuickConnect(opts)), opts)
    }
    assert.deepEqual(parse('electerm-remote://192.168.1.2'), remote)
    assert.deepEqual(parse('electerm-remote://:********@192.168.1.2:7443'), remote)
    assert.deepEqual(parse('electerm://:secret@192.168.1.2?type=electerm-remote'), { ...remote, password: 'secret' })
    for (const address of ['example.com', '8.8.8.8', '10.0.0.256', 'user:pass@10.0.0.1', '10.0.0.1:0',
      '10.0.0.1:70000', ':pass@10.0.0.1:', ':pass@10.0.0.1:123abc', ':pass@10.0.0.1:1.5']) {
      assert.equal(parse('electerm-remote://' + address), null, address)
    }
  }
})

test('copying an SSH bookmark preserves its remote locale choice', async () => {
  const { stringifyQuickConnect } = await import('../../client/common/quick-connect-string.ts')
  const bookmark = { type: 'ssh', host: 'example.test' }
  const url = stringifyQuickConnect({ ...bookmark, envLang: '' })
  assert.equal(parseQuickConnect(url).envLang, '')
  assert.equal(stringifyQuickConnect(bookmark), 'ssh://example.test')
  assert.equal(parseQuickConnect(stringifyQuickConnect(bookmark)).envLang, 'en_US.UTF-8')
})
