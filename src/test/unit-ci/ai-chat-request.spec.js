const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadStoreModule } = require('../common/load-store-actions')

async function setup (history, runGlobalAsync) {
  const store = {
    aiChatHistory: history,
    getLangName: () => 'English',
    updateAiHistoryEntry: (id, patch) => Object.assign(history.find(item => item.id === id), patch),
    onError: assert.fail,
    removeAiHistory: assert.fail
  }
  return loadStoreModule('../components/ai/ai-chat-request', { store, pre: { runGlobalAsync } }, {
    '../../common/error-text': require('../../client/common/error-text.ts'),
    './ai-guardrails': { appendMandatoryGuardrails: role => role },
    './ai-context': require('../../client/components/ai/ai-context.ts'),
    './ai-compress': { autoCompressEnabled: () => false, autoCompressSession: async () => {} }
  })
}

test('only the live request can start or stop a stream, including across navigation', async () => {
  const item = { id: 7, chatSessionId: 'one', prompt: 'first', timestamp: 1 }
  const restored = { ...item, id: '7', isStreaming: true, sessionId: 'restored' }
  const received = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const calls = []
  const chat = await setup([item, restored], async (method, arg) => {
    calls.push([method, arg])
    if (method === 'AIchat') return { isStream: true, sessionId: 'live', content: 'partial' }
    if (method === 'getStreamContent') {
      received.resolve()
      return pending.promise
    }
    return { stopped: true }
  })
  const request = chat.startChatRequest(item, {}, assert.fail)
  await received.promise
  assert.equal(chat.isChatRequestStreaming({ ...item }), true)
  assert.equal(chat.isChatRequestStreaming(restored), false)
  await chat.startChatRequest({ ...item }, {})
  await chat.stopChatRequest(restored)
  await chat.stopChatRequest({ ...item })
  pending.resolve({ hasMore: false, content: 'late response' })
  await request
  assert.equal(item.response, 'partial')
  assert.equal(item.isStreaming, false)
  assert.deepEqual(calls, [['AIchat', 'first'], ['getStreamContent', 'live'], ['stopStream', 'live']])
})

test('a failed image turn only offers to omit earlier images when the request included them', async () => {
  const image = { imageFile: 'screen.png', name: 'screen.png', size: 10 }
  const item = { id: 'a', chatSessionId: 'one', timestamp: 1, prompt: 'first', attachments: [image] }
  const next = { ...item, timestamp: 2, id: 'b', prompt: 'second' }
  const chat = await setup([item, next], async () => { throw new Error('too large') })
  await chat.startChatRequest(item, {})
  assert.equal(item.requestError, 'too large')
  assert.equal(item.hasEarlierImages, false)
  item.requestError = ''
  await chat.startChatRequest(next, {})
  assert.equal(next.hasEarlierImages, true)
  next.omitEarlierImages = true
  await chat.startChatRequest(next, {})
  assert.equal(next.hasEarlierImages, false)
})
