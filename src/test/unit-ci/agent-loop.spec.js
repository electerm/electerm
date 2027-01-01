const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolveClientImport = require('../common/resolve-client-import')

async function setup (t, runGlobalAsync) {
  // Load the renderer loop without importing the Electron tools and approval UI.
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === './agent-tools') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export const agentTools = [], executeToolCall = (...args) => window.runTool(...args)'
        }
      }
      return resolveClientImport(name, context, next)
    }
  })
  const { runAgentLoop, stopAgentRun } = await import('../../client/components/ai/agent.ts').finally(() => hook.deregister())
  const entry = { id: 'long-run', prompt: 'Check each item' }
  const run = {}
  const streaming = []
  global.window = {
    translate: key => key,
    runTool: async () => 'ok',
    store: {
      config: { agentCompletionNotification: false },
      updateAiHistoryEntry: (id, updates) => Object.assign(entry, updates)
    },
    pre: { runGlobalAsync }
  }
  t.after(() => { delete global.window })
  return {
    entry,
    streaming,
    start: () => runAgentLoop(entry, { languageAI: 'English' }, run, value => streaming.push(value)),
    stop: () => stopAgentRun(run)
  }
}

function checkItem (item) {
  const call = { id: 'item-' + item, function: { name: 'check', arguments: JSON.stringify({ item }) } }
  return { message: { role: 'assistant', tool_calls: [call] } }
}

test('the agent can answer after 150 consecutive tool rounds', async t => {
  let requests = 0
  const { entry, start } = await setup(t, async (method, messages) => {
    assert.equal(method, 'AIchatWithTools')
    if (++requests <= 150) return checkItem(requests)
    assert.equal(messages.at(-1).tool_call_id, 'item-150')
    return { message: { role: 'assistant', content: 'All checked' } }
  })

  await start()
  assert.equal(requests, 151)
  assert.equal(entry.response, 'All checked')
  assert.equal(window.store.agentRunning, false)
})

test('stopping during a tool call prevents the next model request', async t => {
  let requests = 0
  const { entry, start, stop } = await setup(t, async () => {
    assert.equal(++requests, 1)
    return checkItem(1)
  })
  window.runTool = async () => {
    await stop()
    return 'ok'
  }

  await start()
  assert.match(entry.response, /stopped/)
  assert.equal(window.store.agentRunning, false)
})

test('the transcript tracks resolved arguments and keeps earlier tool states redacted', async t => {
  let running
  let requests = 0
  const { entry, start, streaming } = await setup(t, async (method, messages) => {
    if (++requests === 1) {
      const { message } = checkItem(1)
      message.content = ['Check', { type: 'text', text: 'ing' }]
      return { message, usage: { promptTokens: 120, completionTokens: 10, totalTokens: 130 } }
    }
    assert.equal(window.store.aiContextInfo.measuredTokens, 120)
    assert.deepEqual(messages.at(-1), { role: 'tool', tool_call_id: 'item-1', content: 'ok' })
    return { message: { role: 'assistant', content: ['All ', { type: 'output_text', text: 'checked' }] } }
  })
  window.runTool = async (name, args, { onStart }) => {
    onStart({ ...args, tabId: 'tab', nested: { password: 'hidden' } })
    running = entry.toolCalls[0]
    return 'ok'
  }

  await start()
  assert.deepEqual(streaming, [true, false])
  assert.equal(running.status, 'running')
  assert.deepEqual(running.args, { item: 1, tabId: 'tab', nested: { password: '••••' } })
  assert.deepEqual(entry.toolCalls[0], { ...running, status: 'completed', result: 'ok' })
  assert.equal(entry.response, 'Checking\n\nAll checked')
  assert.equal(entry.response.slice(entry.finalResponseStart), 'All checked')
})

test('malformed arguments never run and tool failures go back to the matching call', async t => {
  let requests = 0
  let executions = 0
  const { entry, start } = await setup(t, async (method, messages) => {
    if (++requests === 1) {
      const { message } = checkItem(1)
      message.tool_calls[0].function.arguments = '{"item":'
      message.tool_calls.push(...checkItem(2).message.tool_calls)
      return { message }
    }
    assert.deepEqual(messages.slice(-2), [
      { role: 'tool', tool_call_id: 'item-1', content: 'Invalid tool arguments JSON' },
      { role: 'tool', tool_call_id: 'item-2', content: 'Unavailable' }
    ])
    return { message: { role: 'assistant', content: 'Failed' } }
  })
  window.runTool = async () => {
    executions++
    throw new Error('Unavailable')
  }
  await start()
  assert.equal(executions, 1)
  assert.deepEqual(entry.toolCalls.map(call => call.status), ['error', 'error'])
})

test('stopping cancels the pending request by ID and ignores a late reply', async t => {
  let requestId
  let cancelled
  let finish
  const { entry, start, stop, streaming } = await setup(t, async (method, ...args) => {
    if (method === 'abortAIRequest') {
      cancelled = args[0]
      return { aborted: true }
    }
    requestId = args.at(-1)
    return new Promise(resolve => { finish = resolve })
  })
  const pending = start()
  await stop()
  assert.equal(typeof requestId, 'string')
  assert.equal(cancelled, requestId)
  assert.equal(window.store.agentRunning, false)
  finish({ message: { role: 'assistant', content: 'Late reply' } })
  await pending
  assert.deepEqual(streaming, [true, false])
  assert.equal(entry.response, '\n\n*(stopped)*')
})
