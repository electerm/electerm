import type { ChatEntry } from '../../store/ai-chat'
import { errorText } from '../../common/error-text'
import { getAIHistoryConfig, type AIConfig } from './ai-config-props'
import { requestAgentNotificationPermission } from '../../common/ai-feature'
import wait from '../../common/wait'
import { runAgentLoop, stopAgentRun, type AgentRun } from './agent'
import { appendMandatoryGuardrails } from './ai-guardrails'
import { buildSessionMessages, summarizeContext, type AIMessage } from './ai-context'
import { shouldAutoCompress, canCompact, splitPendingTurn, compactAskMessages } from './ai-auto-compress'
import { summarizeMessages, autoCompressSession, autoCompressEnabled } from './ai-compress'

interface ChatRequest extends AgentRun {
  streaming: boolean
  sessionId?: string
}

// Only this renderer can stop its live requests. History can also contain
// entries restored from disk or from another window.
const liveRequests = new Map<ChatEntry['id'], ChatRequest>()

export function isChatRequestStreaming (item: ChatEntry) {
  return !!liveRequests.get(item.id)?.streaming
}

function setStreaming (id: ChatEntry['id'], run: ChatRequest, streaming: boolean) {
  if (run.streaming === streaming) return
  run.streaming = streaming
  window.store.updateAiHistoryEntry(id, { isStreaming: streaming })
}

async function compactBeforeSending (item: ChatEntry, config: Partial<AIConfig>, messages: AIMessage[]) {
  const { context } = splitPendingTurn(messages)
  if (!canCompact(context)) return messages
  window.store.updateAiHistoryEntry(item.id, { autoCompressCount: 1 })
  const summary = await summarizeMessages(context, config)
  if (summary) return compactAskMessages(messages, summary)
  window.store.updateAiHistoryEntry(item.id, { autoCompressCount: 0 })
  return messages
}

async function sendAskRequest (
  item: ChatEntry,
  config: Partial<AIConfig>,
  role: string,
  messages: AIMessage[] | null,
  run: ChatRequest
) {
  if (messages && autoCompressEnabled() && shouldAutoCompress(summarizeContext(messages, {
    model: config.modelAI,
    contextLength: config.contextLengthAI
  }))) {
    messages = await compactBeforeSending(item, config, messages)
  }
  const result = await window.pre.runGlobalAsync(
    'AIchat', item.prompt, config.modelAI, role, config.baseURLAI,
    config.apiPathAI, config.apiKeyAI, config.proxyAI, true, config.authHeaderNameAI, messages
  )
  if (result?.error) throw new Error(result.error)
  let answer = typeof result?.response === 'string' ? result.response : ''
  if (result?.isStream && result.sessionId) {
    run.sessionId = result.sessionId
    setStreaming(item.id, run, true)
    window.store.updateAiHistoryEntry(item.id, {
      sessionId: result.sessionId,
      response: result.content || ''
    })
    while (!run.current) {
      const stream = await window.pre.runGlobalAsync('getStreamContent', run.sessionId)
      if (run.current || stream.error === 'Session not found') return
      if (stream.error) throw new Error(stream.error)
      answer = stream.content || ''
      window.store.updateAiHistoryEntry(item.id, { response: answer })
      if (!stream.hasMore) break
      await wait(200)
    }
    if (run.current) return
    setStreaming(item.id, run, false)
  } else if (answer) {
    window.store.updateAiHistoryEntry(item.id, { response: answer })
  }
  if (!answer.trim()) throw new Error('The provider finished without an answer.')
  run.onAnswered?.()
  // Now the answer belongs to the stored context for the next turn.
  await autoCompressSession(item.chatSessionId, config)
}

// The submitter has already appended this turn and captured its provider
// settings. Navigation can unmount any transcript while the request runs.
export async function startChatRequest (
  item: ChatEntry,
  config: Partial<AIConfig> | null | undefined,
  onAnswered?: () => void
) {
  const { store } = window
  if (!config) {
    store.onError(new Error('The AI configuration for this message is unavailable.'))
    return
  }
  if (liveRequests.has(item.id)) return
  const run: ChatRequest = { current: false, streaming: false, onAnswered }
  liveRequests.set(item.id, run)
  let hasImages = false
  let hasEarlierImages = false
  try {
    const lang = config.languageAI || store.getLangName()
    const role = appendMandatoryGuardrails((config.roleAI || '') + `;用[${lang}]回复`)
    const messages = buildSessionMessages({
      history: store.aiChatHistory,
      chatSessionId: item.chatSessionId,
      upto: item.timestamp,
      excludeId: item.id,
      role
    })
    // One pass can distinguish earlier attachments from the pending turn.
    const firstImage = messages?.findIndex(m => m.role === 'user' &&
      Array.isArray(m.content) && m.content.some(p => p.type === 'image_url')) ?? -1
    hasImages = firstImage !== -1
    hasEarlierImages = hasImages && firstImage < (messages?.length ?? 0) - 1
    if (item.mode === 'agent') {
      await runAgentLoop(item, config, run, streaming => setStreaming(item.id, run, streaming), messages)
    } else {
      await sendAskRequest(item, config, role, messages, run)
    }
  } catch (error) {
    if (!run.current) {
      const entry = store.aiChatHistory.find(h => h.id === item.id)
      if ((hasImages || item.requestError) && entry && !entry.toolCalls?.length) {
        store.updateAiHistoryEntry(item.id, { requestError: errorText(error), hasEarlierImages })
      } else {
        if (item.mode !== 'agent') store.removeAiHistory(item.id)
        store.onError(error)
      }
    }
  } finally {
    setStreaming(item.id, run, false)
    liveRequests.delete(item.id)
  }
}

export function retryImageRequest (item: ChatEntry, isAgent: boolean, omitEarlierImages = false) {
  const { store } = window
  if (!item.requestError || item.toolCalls?.length || liveRequests.has(item.id) || (item.mode === 'agent' && (!isAgent || store.agentRunning))) return
  if (store.aiConfigMissing()) {
    store.toggleAIConfig()
    return
  }
  requestAgentNotificationPermission(item.mode)
  const config = { ...store.activeAIConfig }
  const updates = {
    ...getAIHistoryConfig(config),
    omitEarlierImages: omitEarlierImages || !!item.omitEarlierImages,
    response: '',
    sessionId: null,
    autoCompressCount: 0
  }
  store.updateAiHistoryEntry(item.id, updates)
  return startChatRequest({ ...item, ...updates }, config, () => {
    // A summary taken after the failed turn omitted its answer. This also
    // removes in-flight summary placeholders, whose late updates are ignored.
    const history = store.aiChatHistory
    const index = history.findIndex(entry => entry.id === item.id)
    if (index < 0) return
    const valid = history.filter((entry, i) => {
      if (!entry.compressed || entry.chatSessionId !== item.chatSessionId) return true
      return entry.timestamp < item.timestamp || (entry.timestamp === item.timestamp && i < index)
    })
    // Publish the answer as context and drop obsolete summaries together.
    store.aiChatHistory = valid.map(entry => entry.id === item.id
      ? { ...entry, requestError: '', hasEarlierImages: false }
      : entry)
  })
}

export async function stopChatRequest (item: ChatEntry) {
  const run = liveRequests.get(item.id)
  if (!run?.streaming) return
  if (item.mode === 'agent') {
    setStreaming(item.id, run, false)
    await stopAgentRun(run)
  } else if (run.sessionId) {
    try {
      await window.pre.runGlobalAsync('stopStream', run.sessionId)
      run.current = true
    } catch (error) {
      console.error('Error stopping stream:', error)
    }
  }
}
