/**
 * Unit tests for the sync-data cipher (src/app/lib/enc.js).
 *
 * This is the client-side encryption used for sync passwords (bookmarks /
 * profiles payloads), so the properties that matter are:
 *   - round trip works for the async entry points the sync store calls
 *   - ciphertext never contains the plaintext and carries a fresh IV/salt
 *   - a wrong password fails instead of returning garbage
 *   - tampered ciphertext fails (GCM auth tag) instead of decrypting
 *   - the legacy aes-192-cbc format (pre-GCM sync data) still decrypts
 *
 * Run with: node --test src/test/unit-ci/sync-enc.spec.js
 */

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')

const {
  encrypt,
  decrypt,
  encryptAsync,
  decryptAsync
} = require('../../../src/app/lib/enc')

const pass = 'correct horse battery staple'
const secret = JSON.stringify([{ host: '1.2.3.4', password: 'hunter2' }])

test('AI config sync transfers complete records with or without a sync password', async t => {
  const { encodeSyncData, decryptSyncData } = await import('../../client/common/sync-data-codec.js')
  global.window = {
    pre: { runGlobalAsync: (name, ...args) => ({ encryptAsync, decryptAsync })[name](...args) }
  }
  t.after(() => { delete global.window })
  const route = {
    nameAI: 'Work',
    baseURLAI: 'https://alice:provider-password@api.example/v1',
    apiPathAI: '/chat?token=custom-token',
    proxyAI: 'socks5://user:proxy-password@proxy.example:1080',
    authHeaderNameAI: 'Authorization: Custom header',
    modelAI: 'model'
  }
  const configs = [{ ...route, id: 'one', apiKeyAI: 'first-key' }, { ...route, id: 'two', apiKeyAI: '' }]
  for (const password of ['', pass]) {
    const data = await encodeSyncData(configs, password, 'aiConfigs')
    if (password) {
      assert.match(data, /^gcm:/)
      assert.doesNotMatch(data, /first-key|provider-password|custom-token|proxy-password/)
    } else {
      assert.deepEqual(JSON.parse(data), configs)
    }
    const imported = JSON.parse(await decryptSyncData(data, password, 'aiConfigs'))
    assert.deepEqual(imported, configs)
  }
  await assert.rejects(decryptSyncData(JSON.stringify(configs), pass, 'aiConfigs'), /plaintext/)
})

describe('sync enc: gcm format', () => {
  test('encryptAsync produces gcm:iv:salt:authtag:ciphertext', async () => {
    const out = await encryptAsync(secret, pass)
    const parts = out.split(':')
    assert.strictEqual(parts.length, 5)
    assert.strictEqual(parts[0], 'gcm')
    // iv 12 bytes, salt 16 bytes, authTag 16 bytes, all hex
    assert.strictEqual(parts[1].length, 24)
    assert.strictEqual(parts[2].length, 32)
    assert.strictEqual(parts[3].length, 32)
    assert.match(parts[4], /^[0-9a-f]+$/)
  })

  test('ciphertext does not leak plaintext', async () => {
    const out = await encryptAsync(secret, pass)
    assert.ok(!out.includes('hunter2'))
    assert.ok(!out.includes('1.2.3.4'))
  })

  test('fresh iv and salt per encryption (no deterministic output)', async () => {
    const a = await encryptAsync(secret, pass)
    const b = await encryptAsync(secret, pass)
    assert.notStrictEqual(a, b)
    const [iva, salta] = a.split(':').slice(1, 3)
    const [ivb, saltb] = b.split(':').slice(1, 3)
    assert.notStrictEqual(iva, ivb)
    assert.notStrictEqual(salta, saltb)
  })
})

describe('sync enc: round trip', () => {
  test('async round trip (what the sync store uses)', async () => {
    const enc = await encryptAsync(secret, pass)
    assert.strictEqual(await decryptAsync(enc, pass), secret)
  })

  test('sync round trip', () => {
    const enc = encrypt(secret, pass)
    assert.strictEqual(decrypt(enc, pass), secret)
  })

  test('empty string payload round trips', async () => {
    const enc = await encryptAsync('', pass)
    assert.strictEqual(await decryptAsync(enc, pass), '')
  })

  test('non-ascii payload round trips', async () => {
    const s = '主机密码 hunter2 日本語'
    const enc = await encryptAsync(s, pass)
    assert.strictEqual(await decryptAsync(enc, pass), s)
  })
})

describe('sync enc: failure modes', () => {
  test('wrong password throws instead of returning garbage', async () => {
    const enc = await encryptAsync(secret, pass)
    await assert.rejects(
      () => decryptAsync(enc, 'wrong password'),
      /Unsupported state or unable to authenticate data/
    )
  })

  test('tampered ciphertext throws (gcm auth tag)', async () => {
    const enc = await encryptAsync(secret, pass)
    const parts = enc.split(':')
    // flip one hex nibble of the ciphertext body
    const body = parts[4]
    const flipped = (body[0] === 'a' ? 'b' : 'a') + body.slice(1)
    const tampered = [...parts.slice(0, 4), flipped].join(':')
    await assert.rejects(() => decryptAsync(tampered, pass))
  })

  test('tampered auth tag throws', async () => {
    const cipher = await encryptAsync(secret, pass)
    const parts = cipher.split(':')
    const tag = parts[3]
    const flipped = (tag[0] === 'a' ? 'b' : 'a') + tag.slice(1)
    const tampered = [...parts.slice(0, 3), flipped, parts[4]].join(':')
    await assert.rejects(() => decryptAsync(tampered, pass))
  })

  test('truncated gcm payload throws', async () => {
    await assert.rejects(() => decryptAsync('gcm:aa:bb', pass))
  })
})

describe('sync enc: legacy format', () => {
  // Records written before the gcm format switch: aes-192-cbc, static
  // zero IV, static 'salt' salt, bare hex (no marker). decrypt must keep
  // reading them, otherwise every pre-existing sync payload is lost.
  function legacyEncrypt (str, password) {
    const key = crypto.scryptSync(password, 'salt', 24)
    const cipher = crypto.createCipheriv('aes-192-cbc', key, Buffer.alloc(16, 0))
    let out = cipher.update(str, 'utf8', 'hex')
    out += cipher.final('hex')
    return out
  }

  test('legacy ciphertext still decrypts (async and sync)', async () => {
    const legacy = legacyEncrypt(secret, pass)
    assert.ok(!legacy.startsWith('gcm:'))
    assert.strictEqual(await decryptAsync(legacy, pass), secret)
    assert.strictEqual(decrypt(legacy, pass), secret)
  })

  test('legacy ciphertext with wrong password throws', async () => {
    const legacy = legacyEncrypt(secret, pass)
    await assert.rejects(() => decryptAsync(legacy, 'nope'))
  })
})

test('plaintext bookmark sync preserves matching local Expect responses on repeated downloads', async () => {
  const { encodeSyncData } = await import('../../client/common/sync-data-codec.js')
  const { restoreSyncedBookmarks } = await import('../../client/common/sync-bookmarks.js')
  const local = [{
    id: 'bookmark',
    host: 'original',
    title: 'Original',
    runScripts: [
      { script: 'sudo su' },
      { type: 'expect', prompt: 'Password:', password: true, response: 'saved' }
    ]
  }]
  const snapshot = await encodeSyncData(local, '', 'bookmarks')
  assert.doesNotMatch(snapshot, /saved/)
  const [incoming] = JSON.parse(snapshot)
  const display = {
    title: 'Renamed',
    description: 'Production bookmark',
    fontSize: 18,
    fontFamily: 'monospace',
    enableTerminalImage: true,
    displayRaw: true,
    terminalBackground: { terminalBackgroundImagePath: 'wallpaper.png' }
  }
  Object.assign(incoming, display)
  const first = restoreSyncedBookmarks([structuredClone(incoming)], local)
  const second = restoreSyncedBookmarks([structuredClone(incoming)], first)
  for (const [field, value] of Object.entries(display)) assert.deepEqual(second[0][field], value)
  assert.equal(second[0].runScripts[1].response, 'saved')
  assert.equal(local[0].proxy, undefined)

  for (const change of [
    row => { row.id = 'new' },
    row => { row.host = 'other' },
    row => { row.username = 'other' },
    row => { row.connectionHoppings = [{ host: 'other' }] },
    row => { row.runScripts[0].script = 'other' },
    row => { row.runScripts[1].prompt = 'Other:' },
    row => { row.runScripts[1].password = false }
  ]) {
    const changed = structuredClone(incoming)
    change(changed)
    assert.equal(restoreSyncedBookmarks([changed], local)[0].runScripts[1].response, undefined)
  }
  incoming.runScripts[1].response = 'replaced'
  assert.equal(restoreSyncedBookmarks([incoming], local)[0].runScripts[1].response, 'replaced')
})

test('plaintext bookmark restore binds Expect credentials to effective profiles and proxy routes', async () => {
  const { encodeSyncData } = await import('../../client/common/sync-data-codec.js')
  const { restoreSyncedBookmarks, syncedBookmarkRouteCheck } = await import('../../client/common/sync-bookmarks.js')
  const local = {
    id: 'bookmark',
    host: 'work',
    profile: 'target',
    authType: 'profiles',
    connectionHoppings: [{ host: 'jump', authType: 'profiles', profile: 'gateway' }],
    runScripts: [{ type: 'expect', prompt: 'Password:', password: true, response: 'local-only' }]
  }
  const previous = [{ id: 'target', username: 'alice' }, { id: 'gateway', username: 'bob' }]
  const config = { enableGlobalProxy: true, proxy: 'socks5://first' }
  async function restore (bookmark, profiles, updatedConfig, nested = false) {
    const row = nested ? { id: 'group', items: [bookmark] } : bookmark
    const plaintext = await encodeSyncData([row], '', 'bookmarks')
    const check = syncedBookmarkRouteCheck(previous, profiles, config, updatedConfig)
    const [restored] = restoreSyncedBookmarks(JSON.parse(plaintext), [row], check)
    return (nested ? restored.items[0] : restored).runScripts[0].response
  }
  for (const nested of [false, true]) {
    assert.equal(await restore(local, previous, {}, nested), 'local-only')
    assert.equal(await restore(local, [{ ...previous[0], username: 'changed' }, previous[1]], {}, nested), undefined)
    assert.equal(await restore(local, [previous[0], { ...previous[1], privateKeyPath: '/new' }], {}, nested), undefined)
    assert.equal(await restore(local, [previous[0]], {}, nested), undefined)
    assert.equal(await restore(local, previous, { proxy: 'socks5://second' }, nested), undefined)
    const pinned = { ...local, proxy: 'socks5://pinned' }
    assert.equal(await restore(pinned, previous, { proxy: 'socks5://second' }, nested), 'local-only')
  }
})

test('renaming a password-manager target does not transfer its saved Expect response', async () => {
  const { encodeSyncData } = await import('../../client/common/sync-data-codec.js')
  const { restoreSyncedBookmarks, syncedBookmarkRouteCheck } = await import('../../client/common/sync-bookmarks.js')
  for (const [auth, expected, profilePassword] of [
    [{ usePasswordManager: true }, undefined],
    [{ usePasswordManager: false }, 'saved'],
    [{ usePasswordManager: true, password: 'explicit' }, 'saved'],
    [{ usePasswordManager: true, password: 'unused', authType: 'profiles', profile: 'work' }, undefined],
    [{ usePasswordManager: true, authType: 'profiles', profile: 'work' }, 'saved', 'supplied']
  ]) {
    const local = {
      id: 'id',
      host: 'host',
      title: 'Original',
      runScripts: [{ type: 'expect', prompt: 'Password:', password: true, response: 'saved' }],
      ...auth
    }
    const profiles = [{ id: 'work', username: 'alice', password: profilePassword }]
    const check = syncedBookmarkRouteCheck(profiles, structuredClone(profiles), {}, {})
    const rows = JSON.parse(await encodeSyncData([local], '', 'bookmarks'))
    assert.equal(restoreSyncedBookmarks(rows, [local], check)[0].runScripts[0].response, 'saved')
    rows[0].title = 'Changed'
    const [restored] = restoreSyncedBookmarks(rows, [local], check)
    assert.equal(restored.runScripts[0].response, expected)
    assert.equal(restored.title, 'Changed')
  }
})
