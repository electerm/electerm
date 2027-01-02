const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const { join } = require('path')
const { generateKeyPairSync } = require('@electerm/ssh2/lib/keygen.js')

const {
  appendKnownHost,
  buildHostMismatchPrompt,
  checkKnownHosts,
  getHostKeyMeta,
  matchesKnownHostField,
  removeKnownHost,
  replaceKnownHost
} = require('../../../src/app/server/ssh-known-hosts')

function createHostKey (label) {
  const pair = generateKeyPairSync('ed25519')
  return Buffer.from(`${pair.public} ${label}`.trim().split(/\s+/)[1], 'base64')
}

function hashHost (host) {
  const salt = crypto.randomBytes(20)
  const digest = crypto.createHmac('sha1', salt).update(host).digest('base64')
  return `|1|${salt.toString('base64')}|${digest}`
}

describe('ssh known_hosts verification', () => {
  test('matches hashed host entries', () => {
    const host = 'example.test'
    const token = hashHost(host)
    assert.equal(matchesKnownHostField(token, host, 22), true)
    assert.equal(matchesKnownHostField(token, 'other.test', 22), false)
  })

  test('treats same-type key changes as mismatches', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const originalKey = createHostKey('original')
      const changedKey = createHostKey('changed')
      await appendKnownHost({
        host: 'example.test',
        port: 22,
        hostKey: originalKey,
        knownHostsPath
      })
      const result = await checkKnownHosts({
        host: 'example.test',
        port: 22,
        hostKey: changedKey,
        knownHostsPath
      })
      assert.equal(result.status, 'mismatch')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('writes and re-reads a non-default port entry', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const hostKey = createHostKey('port-2222')
      const meta = getHostKeyMeta(hostKey)
      await appendKnownHost({
        host: '127.0.0.1',
        port: 2222,
        hostKey,
        knownHostsPath
      })
      const content = await fs.promises.readFile(knownHostsPath, 'utf8')
      assert.match(content, /^\[127\.0\.0\.1\]:2222 ssh-ed25519 /)
      const result = await checkKnownHosts({
        host: '127.0.0.1',
        port: 2222,
        hostKey,
        knownHostsPath
      })
      assert.equal(result.status, 'match')
      assert.equal(result.meta.sha256, meta.sha256)
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('removeKnownHost removes matching entry', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const key1 = createHostKey('host1')
      const key2 = createHostKey('host2')
      await appendKnownHost({
        host: 'host1.test',
        port: 22,
        hostKey: key1,
        knownHostsPath
      })
      await appendKnownHost({
        host: 'host2.test',
        port: 22,
        hostKey: key2,
        knownHostsPath
      })
      await removeKnownHost({
        host: 'host1.test',
        port: 22,
        keyType: 'ssh-ed25519',
        knownHostsPath
      })
      const result1 = await checkKnownHosts({
        host: 'host1.test',
        port: 22,
        hostKey: key1,
        knownHostsPath
      })
      assert.equal(result1.status, 'not-found')
      const result2 = await checkKnownHosts({
        host: 'host2.test',
        port: 22,
        hostKey: key2,
        knownHostsPath
      })
      assert.equal(result2.status, 'match')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('replaceKnownHost updates a changed key', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const originalKey = createHostKey('original')
      const newKey = createHostKey('new')
      await appendKnownHost({
        host: 'router.test',
        port: 22,
        hostKey: originalKey,
        knownHostsPath
      })
      await replaceKnownHost({
        host: 'router.test',
        port: 22,
        hostKey: newKey,
        knownHostsPath
      })
      const oldResult = await checkKnownHosts({
        host: 'router.test',
        port: 22,
        hostKey: originalKey,
        knownHostsPath
      })
      assert.equal(oldResult.status, 'mismatch')
      const newResult = await checkKnownHosts({
        host: 'router.test',
        port: 22,
        hostKey: newKey,
        knownHostsPath
      })
      assert.equal(newResult.status, 'match')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('buildHostMismatchPrompt returns a confirm prompt with warning', () => {
    const meta = {
      keyType: 'ssh-ed25519',
      sha256: 'AAABBBCCC123'
    }
    const prompt = buildHostMismatchPrompt({
      host: 'router.test',
      port: 22,
      meta,
      knownHostsPath: '/home/user/.ssh/known_hosts'
    })
    assert.equal(prompt.mode, 'confirm')
    assert.equal(prompt.submitText, 'Update Key')
    assert.equal(prompt.cancelText, 'Reject')
    assert.ok(prompt.instructions.some(i => i.includes('WARNING')))
    assert.ok(prompt.instructions.some(i => i.includes('router.test')))
  })

  test('supports wildcard host patterns', () => {
    assert.equal(matchesKnownHostField('*.example.test', 'host.example.test', 22), true)
    assert.equal(matchesKnownHostField('ho*.example.test', 'host.example.test', 22), true)
    assert.equal(matchesKnownHostField('host?.example.test', 'hosts.example.test', 22), true)
    assert.equal(matchesKnownHostField('!*.example.test', 'host.example.test', 22), false)
    assert.equal(matchesKnownHostField('*.example.test', 'other.test', 22), false)
  })

  test('ignores @cert-authority entries instead of reporting a mismatch', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const caKey = createHostKey('ca').toString('base64')
      const hostKey = createHostKey('host')
      await fs.promises.writeFile(
        knownHostsPath,
        [
          `@cert-authority *.example.test ssh-ed25519 ${caKey}`,
          `@cert-authority exact.example.test ssh-ed25519 ${caKey}`,
          ''
        ].join('\n')
      )
      const wildcardResult = await checkKnownHosts({
        host: 'host.example.test',
        port: 22,
        hostKey,
        knownHostsPath
      })
      assert.equal(wildcardResult.status, 'not-found')
      const exactResult = await checkKnownHosts({
        host: 'exact.example.test',
        port: 22,
        hostKey,
        knownHostsPath
      })
      assert.equal(exactResult.status, 'not-found')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('unsupported markers are preserved but never count as saved keys', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const options = { host: 'Example.Test', port: 22, knownHostsPath }
    const hostKey = createHostKey('unsupported')
    const line = `@other example.test ssh-ed25519 ${hostKey.toString('base64')}\n`
    await fs.promises.writeFile(knownHostsPath, line)
    assert.equal((await checkKnownHosts({ ...options, hostKey })).status, 'not-found')
    await replaceKnownHost({ ...options, hostKey: createHostKey('new') })
    assert.ok((await fs.promises.readFile(knownHostsPath, 'utf8')).startsWith(line))
    assert.equal((await checkKnownHosts({ ...options, hostKey })).status, 'mismatch')
  })

  test('replaceKnownHost keeps @cert-authority entries', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const caKey = createHostKey('ca').toString('base64')
      const originalKey = createHostKey('original')
      const newKey = createHostKey('new')
      await appendKnownHost({
        host: 'router.test',
        port: 22,
        hostKey: originalKey,
        knownHostsPath
      })
      const prefix = await fs.promises.readFile(knownHostsPath, 'utf8')
      await fs.promises.writeFile(
        knownHostsPath,
        `@cert-authority *.example.test ssh-ed25519 ${caKey}\n${prefix}`
      )
      await replaceKnownHost({
        host: 'router.test',
        port: 22,
        hostKey: newKey,
        knownHostsPath
      })
      const content = await fs.promises.readFile(knownHostsPath, 'utf8')
      assert.match(content, /^@cert-authority \*\.example\.test ssh-ed25519 /)
      const result = await checkKnownHosts({
        host: 'router.test',
        port: 22,
        hostKey: newKey,
        knownHostsPath
      })
      assert.equal(result.status, 'match')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('keeps servers on different ports of one host apart', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const host = 'example.test'
      const hostKey = createHostKey('host')
      const containerKey = createHostKey('container')
      const newContainerKey = createHostKey('new container')
      const status = async (port, hostKey) => {
        const result = await checkKnownHosts({ host, port, hostKey, knownHostsPath })
        return result.status
      }
      await appendKnownHost({ host, port: 22, hostKey, knownHostsPath })

      // Another key on another port is an unknown server, not a changed key
      assert.equal(await status(2222, containerKey), 'not-found')
      // The same sshd on a second port is already known
      assert.equal(await status(2222, hostKey), 'match')

      await appendKnownHost({ host, port: 2222, hostKey: containerKey, knownHostsPath })
      assert.equal(await status(2222, containerKey), 'match')
      assert.equal(await status(2222, newContainerKey), 'mismatch')
      assert.equal(await status(2222, hostKey), 'mismatch')

      // Updating the key of one port keeps the entry of the other
      await replaceKnownHost({ host, port: 2222, hostKey: newContainerKey, knownHostsPath })
      assert.equal(await status(2222, newContainerKey), 'match')
      assert.equal(await status(22, hostKey), 'match')
      assert.equal(await status(22, containerKey), 'mismatch')
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('a revoked key of a host is refused on every port', async () => {
    const tempDir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    try {
      const knownHostsPath = join(tempDir, 'known_hosts')
      const hostKey = createHostKey('revoked')
      await fs.promises.writeFile(
        knownHostsPath,
        `@revoked example.test ssh-ed25519 ${hostKey.toString('base64')}\n`
      )
      for (const port of [22, 2222]) {
        const result = await checkKnownHosts({
          host: 'example.test',
          port,
          hostKey,
          knownHostsPath
        })
        assert.equal(result.status, 'revoked')
      }
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
    }
  })

  test('host names match in any case, as in OpenSSH', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const hostKey = createHostKey('saved')
    const changedKey = createHostKey('changed')
    const key = `ssh-ed25519 ${hostKey.toString('base64')}`
    const hashed = hashHost('example.test')
    const status = async (host, hostKey) => (await checkKnownHosts({ host, port: 22, hostKey, knownHostsPath })).status

    for (const saved of ['example.test', 'Example.Test', '*.TEST', hashed]) {
      for (const host of ['example.test', 'Example.TEST']) {
        await fs.promises.writeFile(knownHostsPath, `${saved} ${key}\n`)
        assert.equal(await status(host, hostKey), 'match', `${host} against ${saved}`)
        assert.equal(await status(host, changedKey), 'mismatch', `${host} against ${saved}`)
        await fs.promises.writeFile(knownHostsPath, `@revoked ${saved} ${key}\n`)
        assert.equal(await status(host, hostKey), 'revoked', `${host} against ${saved}`)
      }
    }
  })

  test('ASCII case folding keeps distinct internationalized hosts separate', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    // Unicode lowercasing turns the capital sigma here into a final sigma.
    const first = { host: 'ΟΣ-1.TEST', port: 22, knownHostsPath, hostKey: createHostKey('first') }
    const second = { ...first, host: 'ος-1.test', hostKey: createHostKey('second') }
    await appendKnownHost(first)
    assert.equal((await checkKnownHosts(second)).status, 'not-found')
    assert.equal(matchesKnownHostField('ΟΣ-*.TEST', second.host, 22), false)
    assert.equal(matchesKnownHostField('ΟΣ-*.TEST', 'ΟΣ-1.test', 22), true)

    await appendKnownHost(second)
    await replaceKnownHost({ ...second, hostKey: createHostKey('replacement') })
    assert.equal((await checkKnownHosts(first)).status, 'match')
    assert.equal((await checkKnownHosts(second)).status, 'mismatch')
  })

  test('hashes of the original spelling still match, including revocations', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const hostKey = createHostKey('saved')
    const host = 'Example.Test'
    for (const [port, name] of [[22, host], [22, `[${host}]:22`], [2222, `[${host}]:2222`]]) {
      const saved = `${hashHost(name)} ssh-ed25519 ${hostKey.toString('base64')}\n`
      const options = { host, port, hostKey, knownHostsPath }
      await fs.promises.writeFile(knownHostsPath, saved)
      assert.equal((await checkKnownHosts(options)).status, 'match')
      await fs.promises.writeFile(knownHostsPath, '@revoked ' + saved)
      assert.equal((await checkKnownHosts(options)).status, 'revoked')
    }
  })

  test('IPv6 addresses ignore hex case but keep interface names distinct', () => {
    for (const [port, token] of [
      [22, 'FE80::1%NIC1'],
      [22, 'FE80::*NIC1'],
      [22, 'FE80::1?NIC1'],
      [2222, '[FE80::1%NIC1]:2222'],
      [2222, '[FE80::*NIC1]:2222']
    ]) {
      assert.equal(matchesKnownHostField(token, '[fe80::1%NIC1]', port), true)
      assert.equal(matchesKnownHostField(token, 'fe80::1%nic1', port), false)
    }
  })

  test('updating a key preserves other aliases and wildcard matches', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const oldKey = createHostKey('shared')
    const newKey = createHostKey('new')
    for (const [port, field] of [[22, 'example.test,other.test'], [22, '*.test,!skip.test'], [2222, '[*.test]:2222']]) {
      const options = { host: 'Example.Test', port, knownHostsPath }
      const line = `${field} ssh-ed25519 ${oldKey.toString('base64')} shared key\n`
      await fs.promises.writeFile(knownHostsPath, line)
      await replaceKnownHost({ ...options, hostKey: newKey })
      const status = async (host, hostKey) => (await checkKnownHosts({ ...options, host, hostKey })).status
      assert.equal(await status('other.test', oldKey), 'match', field)
      assert.equal(await status('example.test', oldKey), 'mismatch', field)
      assert.equal(await status('example.test', newKey), 'match', field)
      if (port === 22) assert.equal(await status('skip.test', oldKey), 'not-found', field)
      assert.match(await fs.promises.readFile(knownHostsPath, 'utf8'), / shared key\n/)
    }
  })

  test('updating a key replaces the entry saved in another case', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const hostKey = createHostKey('new')
    await appendKnownHost({ host: 'example.test', port: 2222, hostKey: createHostKey('old'), knownHostsPath })
    await replaceKnownHost({ host: 'Example.Test', port: 2222, hostKey, knownHostsPath })
    const content = await fs.promises.readFile(knownHostsPath, 'utf8')
    assert.equal(content, `[example.test]:2222 ssh-ed25519 ${hostKey.toString('base64')}\n`)
  })

  test('host revocations take precedence over saved port keys in either order', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const hostKey = createHostKey('revoked')
    const revoked = `@revoked example.test ssh-ed25519 ${hostKey.toString('base64')}`
    for (const key of [createHostKey('saved'), hostKey]) {
      const saved = `[example.test]:2222 ssh-ed25519 ${key.toString('base64')}`
      for (const lines of [[revoked, saved], [saved, revoked]]) {
        await fs.promises.writeFile(knownHostsPath, lines.join('\n'))
        const result = await checkKnownHosts({ host: 'example.test', port: 2222, hostKey, knownHostsPath })
        assert.equal(result.status, 'revoked')
      }
    }
  })

  test('port exclusions apply to both trusted and revoked fallback keys', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const knownHostsPath = join(dir, 'known_hosts')
    const hostKey = createHostKey('shared')
    for (const [marker, expected] of [['', 'match'], ['@revoked ', 'revoked']]) {
      await fs.promises.writeFile(knownHostsPath,
        `${marker}example.test,![example.test]:2222 ssh-ed25519 ${hostKey.toString('base64')}\n`)
      for (const port of [22, 2222, 3333]) {
        const result = await checkKnownHosts({ host: 'example.test', port, hostKey, knownHostsPath })
        assert.equal(result.status, port === 2222 ? 'not-found' : expected)
      }
    }
  })

  test('updating a saved key preserves port-specific revocations', async t => {
    const dir = await fs.promises.mkdtemp(join(os.tmpdir(), 'electerm-known-hosts-'))
    t.after(() => fs.promises.rm(dir, { recursive: true, force: true }))
    const options = { host: 'example.test', port: 2222, knownHostsPath: join(dir, 'known_hosts') }
    const revoked = createHostKey('revoked')
    const replacement = createHostKey('replacement')
    await appendKnownHost({ ...options, hostKey: revoked })
    await fs.promises.appendFile(options.knownHostsPath,
      `@revoked [example.test]:2222 ssh-ed25519 ${revoked.toString('base64')}\n`)
    const status = async hostKey => (await checkKnownHosts({ ...options, hostKey })).status
    assert.equal(await status(revoked), 'revoked')
    assert.equal(await status(replacement), 'mismatch')
    await replaceKnownHost({ ...options, hostKey: replacement })
    assert.equal(await status(revoked), 'revoked')
    assert.equal(await status(replacement), 'match')
  })
})
