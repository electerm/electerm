import { agentTools } from '../../client/components/ai/agent-tools.ts'
import { runAgentLoop, stopAgentRun, type AgentRun } from '../../client/components/ai/agent.ts'
import type { AgentToolCall } from '../../client/store/ai-chat.ts'
import { applySummary, compactAskMessages, shouldAutoCompress, splitPendingTurn } from '../../client/components/ai/ai-auto-compress.ts'
import { buildAgentMessages, buildSessionMessages, getUsageLevel, summarizeContext } from '../../client/components/ai/ai-context.ts'
import { appendMandatoryGuardrails } from '../../client/components/ai/ai-guardrails.ts'

const role = appendMandatoryGuardrails('Help with the terminal')
const turn = {
  id: 7,
  chatSessionId: 's',
  timestamp: 1,
  prompt: '',
  response: '',
  attachments: [{ name: 'terminal.png', size: 10, imageFile: 'file', imageKey: 'key', imageType: 'image/png' }]
} as const
const messages = buildSessionMessages({ history: [turn], chatSessionId: 's', role, excludeId: turn.id })
// @ts-expect-error A missing session produces no message list.
compactAskMessages(messages, 'summary')
// @ts-expect-error History is ordered by numeric timestamps.
buildSessionMessages({ history: [{ ...turn, timestamp: 'today' }], chatSessionId: 's' })

const { pending } = splitPendingTurn(messages)
pending?.role satisfies 'user' | undefined
if (pending && Array.isArray(pending.content)) {
  for (const part of pending.content) {
    if (part.type === 'text') part.text.trim()
    else if ('imageRef' in part) part.imageRef.file.trim()
    else part.image_url.url.trim()
  }
}
const agent = buildAgentMessages({ systemPrompt: role, conversationMessages: messages, prompt: turn.prompt })
agent.push({
  role: 'assistant',
  content: null,
  reasoning_content: '',
  tool_calls: [{ id: 'call', type: 'function', function: { name: 'list_tabs', arguments: '{}' } }]
})
agent.push({
  role: 'assistant',
  tool_calls: [{ id: 'call-only', function: { name: 'list_tabs', arguments: '{}' } }]
})
agent.push({ role: 'assistant', content: ['All ', { type: 'output_text', text: 'checked' }] })
// @ts-expect-error Only tool turns may omit content.
agent.push({ role: 'assistant' })
agent.push({ role: 'tool', tool_call_id: 'call', content: 'tabs' })
// @ts-expect-error A tool result must identify the call it answers.
agent.push({ role: 'tool', content: 'tabs' })
// @ts-expect-error An image needs an inline URL or stored reference.
agent.push({ role: 'user', content: [{ type: 'image_url' }] })

const info = summarizeContext(agent, { contextLength: '32000', tools: agentTools })
info.measuredTokens = 1200
info.windowSource satisfies 'config' | 'model' | 'default'
getUsageLevel(info.percent) satisfies 'ok' | 'warn' | 'danger' | 'unknown'
if (shouldAutoCompress(info)) applySummary(agent, 'summary')
// @ts-expect-error Percentages are numbers or absent.
shouldAutoCompress({ percent: '80%' })

const run: AgentRun = { current: false, onAnswered: () => {} }
runAgentLoop(turn, { modelAI: 'model' }, run, streaming => {
  window.store.updateAiHistoryEntry(turn.id, { isStreaming: streaming })
}, messages) satisfies Promise<void>
stopAgentRun(run) satisfies Promise<void>
// @ts-expect-error An approval must be cancellable via the controller.
stopAgentRun({ approvalController: new AbortController().signal })
const call: AgentToolCall = { id: 'call', name: 'list_tabs', status: 'running', args: {}, result: null }
window.store.updateAiHistoryEntry(turn.id, { toolCalls: [call] })
// @ts-expect-error The card only supports agent lifecycle states.
call.status = 'pending'
// @ts-expect-error Tool results are serialized before storage.
call.result = { output: 'done' }

window.pre.runGlobalAsync('AIchatWithTools', agent, 'model', '', '', '', '', agentTools).then(reply => {
  reply.message?.role satisfies 'assistant' | undefined
  reply.usage?.promptTokens.toFixed()
  const content = reply.message?.content
  if (Array.isArray(content)) {
    // @ts-expect-error A provider may mix strings with text blocks.
    content[0].text.trim()
  }
})
// @ts-expect-error The tool request takes a conversation.
window.pre.runGlobalAsync('AIchatWithTools', turn.prompt)
// @ts-expect-error Cancellation identifies the in-flight provider request.
window.pre.runGlobalAsync('abortAIRequest', turn.id)
