const { test } = require('node:test')
const assert = require('node:assert/strict')

test('MCP bookmark reads redact nested credentials and return independent data', async () => {
  const { sanitizeBookmark } = await import('../../client/common/mcp-bookmark.js')
  const bookmark = {
    password: 'login',
    quickCommands: [{ command: 'ls', shortcut: 'ctrl+l' }],
    nested: { password: 'legacy', keep: 'ok' }
  }
  const safe = sanitizeBookmark(bookmark)
  assert.equal(safe.hasQuickCommands, true)
  assert.equal(Object.hasOwn(safe, 'password'), false)
  assert.deepEqual(safe.nested, { keep: 'ok' })
  safe.quickCommands[0].command = 'changed'
  safe.nested.keep = 'changed'
  assert.equal(bookmark.quickCommands[0].command, 'ls')
  assert.equal(bookmark.nested.keep, 'ok')
})

test('MCP bookmark reads hide prompt answers, trigger send-values and session env', async () => {
  const { sanitizeBookmark } = await import('../../client/common/mcp-bookmark.js')
  const { default: dangerousSessionFields } = await import('../../client/common/dangerous-session-fields.js')
  const bookmark = {
    id: 'bm1',
    host: 'prod.example.com',
    username: 'deploy',
    interactiveValues: 'prompt-password\notp-answer',
    triggers: [{
      match: { type: 'text', value: '[sudo] password' },
      action: { type: 'send', value: 'sudo-password' }
    }],
    setEnv: 'API_TOKEN=env-token',
    watchers: [{ command: 'curl -H "Authorization: Bearer watcher-token"' }],
    runScripts: [{ type: 'expect', script: 'echo script-secret', response: 'answer' }],
    proxyCommand: 'nc --password proxy-secret %h %p',
    quickCommands: [{ command: 'ls' }]
  }
  const safe = sanitizeBookmark(bookmark)
  const leaked = [
    'prompt-password', 'otp-answer', 'sudo-password', 'env-token',
    'watcher-token', 'script-secret', 'proxy-secret'
  ].filter(secret => JSON.stringify(safe).includes(secret))
  assert.deepEqual(leaked, [])
  // Guards against the read list drifting from the write list again.
  for (const key of dangerousSessionFields) {
    assert.equal(Object.hasOwn(safe, key), false, key)
  }
  for (const key of ['InteractiveValues', 'Triggers', 'SetEnv', 'Watchers', 'RunScripts']) {
    assert.equal(safe[`has${key}`], true, key)
  }
  // Quick commands stay readable and editable: they are not a denied session field.
  assert.deepEqual(safe.quickCommands, [{ command: 'ls' }])
  assert.equal(safe.host, 'prod.example.com')
  assert.equal(safe.username, 'deploy')
})
