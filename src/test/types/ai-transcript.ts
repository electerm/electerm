import type { ComponentProps } from 'react'
import type ChatHistory from '../../client/components/ai/ai-chat-history'
import { isChatRequestStreaming, retryImageRequest, startChatRequest, stopChatRequest } from '../../client/components/ai/ai-chat-request'

const { store, pre } = window
const history: ComponentProps<typeof ChatHistory> = {
  history: store.aiChatHistory,
  isAgent: true,
  agentRunning: store.agentRunning
}
const entry = history.history[0]
startChatRequest(entry, store.activeAIConfig, () => {}) satisfies Promise<void>
stopChatRequest(entry) satisfies Promise<void>
isChatRequestStreaming(entry) satisfies boolean
retryImageRequest(entry, true, false)
// @ts-expect-error Retry mode is a flag.
retryImageRequest(entry, 'agent')

pre.runGlobalAsync('getStreamContent', 'stream').then(result => {
  if (result.isStream) {
    result.content.trim()
    result.hasMore satisfies boolean
  }
})
pre.runGlobalAsync('AIlistModels', 'https://example.test').then(result => result.models?.[0].trim())
// @ts-expect-error A chat history entry can have a numeric ID, a live stream cannot.
pre.runGlobalAsync('stopStream', 7)
