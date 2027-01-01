const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup (t, guardrails = { appendMandatoryGuardrails: text => text }) {
  const storage = new Map()
  const store = {
    currentChatSessionId: 's',
    activeAIConfig: { id: 3, languageAI: 'en', roleAI: 'helper', modelAI: 'model', apiKeyAI: 'fixture', proxyAI: 'proxy' },
    onError: t.mock.fn(),
    aiChatHistory: [
      { id: 1, chatSessionId: 's', timestamp: 2, prompt: 'two', response: 'reply 2', mode: 'agent' },
      { id: '1', chatSessionId: 's', timestamp: 1, prompt: 'one', response: 'reply 1', mode: 'ask' },
      { id: 2, chatSessionId: 'other', timestamp: 3, prompt: 'other', response: '' }
    ]
  }
  const request = t.mock.fn(async () => ({ response: 'summary' }))
  let id = 0
  const methods = await load('ai-chat', { store, pre: { runGlobalAsync: request } }, {
    '@electerm/manate': require('@electerm/manate'),
    '../common/uid': () => 'new-' + ++id,
    '../common/constants/storage.ts': { lastAiChatSessionIdKey: 'session', aiAutoCompressLsKey: 'auto' },
    '../common/safe-local-storage': { setItem: (key, value) => storage.set(key, value) },
    '../components/ai/ai-config-props': require('../../client/components/ai/ai-config-props.ts'),
    '../components/ai/ai-guardrails': guardrails,
    '../components/ai/ai-context': require('../../client/components/ai/ai-context.ts'),
    '../components/ai/ai-auto-compress': require('../../client/components/ai/ai-auto-compress.ts')
  })
  Object.assign(store, methods)
  return { store, request, storage }
}

test('chat updates replace only the edited turn and group sessions by newest activity', async t => {
  const { store, storage } = await setup(t)
  const original = store.aiChatHistory
  const [other, session] = store.getChatSessions()
  assert.equal(other.sessionId, 'other')
  assert.equal(session.timestamp, 2)
  assert.equal(session.firstPrompt, 'two')
  assert.equal(session.messageCount, 2)
  store.updateAiHistoryEntry(1, { response: 'updated' })
  assert.notEqual(store.aiChatHistory, original)
  assert.equal(original[0].response, 'reply 2')
  assert.equal(store.aiChatHistory[0].response, 'updated')
  assert.equal(store.aiChatHistory[1], original[1])
  store.removeAiHistory('1')
  assert.equal(store.aiChatHistory[0].id, 1)
  store.setAiAutoCompress(false)
  assert.equal(storage.get('auto'), 'false')
  store.deleteChatSession('s')
  assert.equal(store.aiChatHistory.length, 1)
  assert.equal(storage.get('session'), store.currentChatSessionId)
  assert.notEqual(store.currentChatSessionId, 's')
  store.loadChatSession('other')
  assert.equal(storage.get('session'), 'other')
  store.clearAllChatSessions()
  assert.equal(store.aiChatHistory.length, 0)
})

test('compression makes one ordered request per session and preserves only public provider metadata', async t => {
  const { store, request } = await setup(t)
  const result = Promise.withResolvers()
  request.mock.mockImplementationOnce(() => result.promise)
  const pending = store.compressChatSession('s')
  const placeholder = store.aiChatHistory.at(-1)
  assert.equal(placeholder.compressed, true)
  assert.equal(placeholder.mode, 'agent')
  assert.equal(placeholder.aiConfigId, 3)
  assert.ok(!('apiKeyAI' in placeholder || 'proxyAI' in placeholder))
  await store.compressChatSession('s')
  assert.equal(request.mock.callCount(), 1)
  const args = request.mock.calls[0].arguments
  assert.equal(args[0], 'AIchat')
  assert.equal(args[8], false)
  assert.deepEqual(args.at(-1).slice(1, -1).map(m => m.content), ['one', 'reply 1', 'two', 'reply 2'])
  result.resolve({ response: 'done' })
  await pending
  assert.equal(store.aiChatHistory.at(-1).response, 'done')
  assert.notEqual(store.aiChatHistory.at(-1), placeholder)
  await store.compressChatSession('s')
  assert.equal(request.mock.callCount(), 1)
})

test('compression removes a failed placeholder and permits retry after a rejected bridge call', async t => {
  const { store, request } = await setup(t)
  request.mock.mockImplementationOnce(async () => { throw new Error('connection closed') })
  await assert.rejects(store.compressChatSession('s'), /connection closed/)
  assert.equal(store.aiChatHistory.length, 3)
  request.mock.mockImplementationOnce(async () => ({ response: '  ' }))
  await store.compressChatSession('s')
  assert.equal(store.onError.mock.callCount(), 1)
  assert.equal(store.aiChatHistory.length, 3)
  await store.compressChatSession('s')
  assert.equal(store.aiChatHistory.at(-1).response, 'summary')
})

test('automatic compression uses the captured provider and keeps chat history intact on provider errors', async t => {
  const { store, request } = await setup(t, require('../../client/components/ai/ai-guardrails.ts'))
  global.window = { store, pre: { runGlobalAsync: request }, et: { mandatoryGuardrails: 'fixture policy' } }
  t.after(() => { delete global.window })
  const { autoCompressSession, sessionContextInfo, summarizeMessages } = await import('../../client/components/ai/ai-compress.ts')
  const config = { ...store.activeAIConfig, contextLengthAI: 1 }
  assert.equal(await autoCompressSession('s', config), false)
  assert.equal(request.mock.callCount(), 0)
  assert.equal(sessionContextInfo('s', config).windowSize, 1)
  store.setAiAutoCompress(true)
  assert.equal(await autoCompressSession('s', config), true)
  assert.equal(request.mock.callCount(), 1)
  const messages = request.mock.calls[0].arguments.at(-1)
  assert.match(messages[0].content, /fixture policy/)
  const after = store.aiChatHistory
  for (const reply of [
    { error: 'unavailable' },
    { response: [{ type: 'text', text: 'summary' }] },
    { response: '   ' }
  ]) {
    request.mock.mockImplementationOnce(async () => reply)
    assert.equal(await summarizeMessages(messages, config), '')
  }
  assert.equal(store.aiChatHistory, after)
})
