import { autoCompressSession, sessionContextInfo, summarizeMessages } from '../../client/components/ai/ai-compress.ts'
import type { ChatEntry } from '../../client/store/ai-chat.ts'

const { store } = window
const turn: ChatEntry = {
  chatSessionId: 'tab',
  id: 4,
  prompt: 'Question',
  response: 'Answer',
  timestamp: Date.now(),
  aiConfigId: 'provider'
}
store.aiChatHistory = [turn]
store.updateAiHistoryEntry(4, { isStreaming: false, flagged: true })
store.compressChatSession('tab', store.activeAIConfig) satisfies Promise<void>
store.getChatSessions()[0].entries[0].prompt.trim()
store.toggleChatSessions()
store.setAiAutoCompress(true)
store.loadChatSession('tab')
store.deleteChatSession('tab')
store.removeAiHistory('4')
store.startNewChat()
store.clearAllChatSessions()
store.explainWithAi('output')
// @ts-expect-error The update operation must preserve the record ID.
store.updateAiHistoryEntry(4, { id: 5 })
// @ts-expect-error Message text must be a string.
store.updateAiHistoryEntry(4, { response: 2 })
// @ts-expect-error A session ID is a string even for legacy numeric message IDs.
store.loadChatSession(4)
// @ts-expect-error Persist a boolean, not a truthy string.
store.setAiAutoCompress('false')
// @ts-expect-error Streaming is a boolean option in the provider call.
window.pre.runGlobalAsync('AIchat', 'prompt', 'model', 'role', 'url', 'path', '', '', 1)

autoCompressSession(turn.chatSessionId) satisfies Promise<boolean>
sessionContextInfo(turn.chatSessionId, { contextLengthAI: 2048 })?.tokens.toFixed()
summarizeMessages([{ role: 'user', content: 'Hello' }], store.activeAIConfig) satisfies Promise<string>
// @ts-expect-error Tool replies are attached to a specific pending call.
summarizeMessages([{ role: 'tool', content: 'Finished' }])
