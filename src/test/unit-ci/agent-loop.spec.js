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
          url: 'data:text/javascript,export const agentTools = [], executeToolCall = () => window.runTool()'
        }
      }
      return resolveClientImport(name, context, next)
    }
  })
  const { runAgentLoop, stopAgentRun } = await import('../../client/components/ai/agent.js').finally(() => hook.deregister())
  const entry = { id: 'long-run', prompt: 'Check each item' }
  const run = {}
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
    start: () => runAgentLoop(entry, { languageAI: 'English' }, run, () => {}),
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
