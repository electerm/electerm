import { createElement, type ComponentProps } from 'react'
import AIChatEntry from '../../client/components/ai/ai-chat-entry'
import AiChatSessions from '../../client/components/ai/ai-chat-sessions'
import { attachmentImageType, readAttachment, buildAttachmentsBlock } from '../../client/components/ai/ai-attachments'

const { store } = window
const props: ComponentProps<typeof AIChatEntry> = {
  aiChatHistory: store.aiChatHistory,
  activeAIConfig: store.activeAIConfig,
  selectedTabIds: store.batchInputSelectedTabIds,
  tabs: store.getTabs(),
  activeTabId: store.activeTabId,
  rightPanelTab: store.rightPanelTab,
  agentRunning: store.agentRunning,
  aiContextInfo: store.aiContextInfo,
  aiAutoCompress: store.aiAutoCompress,
  currentChatSessionId: store.currentChatSessionId,
  showChatSessions: store.showChatSessions
}
createElement(AIChatEntry, props)
// @ts-expect-error The composer selects terminals by ID.
createElement(AIChatEntry, { ...props, selectedTabIds: props.tabs })
createElement(AiChatSessions, {
  sessions: store.getChatSessions(),
  currentChatSessionId: props.currentChatSessionId,
  onLoadSession: store.loadChatSession,
  onDeleteSession: store.deleteChatSession,
  onClearAll: store.clearAllChatSessions
})

declare const file: File
const imageType = attachmentImageType(file)
readAttachment(file, imageType, true).then(data => {
  data.dataUrl?.trim()
  data.content?.trim()
  if (data.tempImage) window.pre.runGlobalAsync('discardChatImage', data.tempImage)
  const draft = { id: 'draft', name: file.name, size: file.size, loading: false, imageType, ...data }
  buildAttachmentsBlock([draft]) satisfies string
  // @ts-expect-error Temporary images are identified by a staging name.
  buildAttachmentsBlock([{ ...draft, tempImage: file }])
})
// @ts-expect-error Pasted images must be staged as bytes.
window.pre.runGlobalAsync('stageChatImage', imageType, file)
