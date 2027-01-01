import { action as manateAction, type writeEmitter } from '@electerm/manate'
import { requestAgentNotificationPermission } from '../common/ai-feature'
import { lastAiChatSessionIdKey, aiChatModeLsKey, aiAutoCompressLsKey } from '../common/constants/storage.ts'
import { settingMap } from '../common/constants/settings.ts'
import * as ls from '../common/safe-local-storage'
import { refsStatic } from '../components/common/ref'
import { requireTermOfUse } from '../common/term-of-use'
import uid from '../common/uid'
import { getAIHistoryConfig, type AIConfig } from '../components/ai/ai-config-props'
import { appendMandatoryGuardrails } from '../components/ai/ai-guardrails'
import { buildSessionMessages, type AIHistoryTurn } from '../components/ai/ai-context'
import { COMPRESS_SUMMARY_PROMPT } from '../components/ai/ai-auto-compress'
import type { DataId } from '../common/bookmark-types'

const action: typeof writeEmitter.action = manateAction

export interface ChatPanel {
  mode: string
  setPrompt(prompt: string): void
  submitExplanation(prompt: string): Promise<void>
}

export interface AgentToolCall {
  id: string
  name: string
  // Rejected arguments can be any JSON value, even when the tool expects an object.
  args: Record<string, unknown> | unknown[] | string | number | boolean | null
  status: 'running' | 'stopped' | 'completed' | 'error'
  result: string | null
}

export interface ChatEntry extends AIHistoryTurn {
  aiConfigId?: DataId
  nameAI?: string
  modelAI?: string
  roleAI?: string
  baseURLAI?: string
  apiPathAI?: string
  apiKeyAI?: string
  proxyAI?: string
  sessionId?: string | null
  mode?: string
  pending?: boolean
  isStreaming?: boolean
  flagged?: boolean
  autoCompressCount?: number
  hasEarlierImages?: boolean
  finalResponseStart?: number
  toolCalls?: AgentToolCall[]
}

export interface ChatSession {
  sessionId: string
  firstPrompt: string
  timestamp: number
  messageCount: number
  entries: ChatEntry[]
}

// One compression per session at a time. The placeholder entry is published
// before the summary arrives, so a second call (auto compress firing while a
// manual one is still waiting on the provider) would summarize the
// placeholder and append a second one.
const compressingSessions = new Set<string>()

export default {
  toggleAIConfig (openEditor = true) {
    requireTermOfUse('ai', () => {
      const { store } = window
      store.storeAssign({
        settingTab: settingMap.aiConfigs,
        settingItem: store.activeAIConfig || store.newAIConfig()
      })
      store.openSettingModal()
      if (openEditor) store.settingMobileView = 'content'
    })
  },

  handleOpenAIPanel () {
    const { store } = window
    store.rightPanelVisible = true
    store.rightPanelTab = 'ai'
    // Ask for AI config right away when AI is not configured yet.
    // This has to happen here (a plain user action) instead of from
    // AIChat's mount effect: a write issued there lands in the very commit
    // that opened the panel, and that update is dropped, so the config
    // editor never showed up on first open.
    if (store.aiConfigMissing()) {
      store.toggleAIConfig()
    }
  },

  // Same toggle contract as toggleInfoPanel: the footer AI button opens and
  // closes its own panel. The open path must go through handleOpenAIPanel so
  // the missing-config prompt still fires; closing must not touch config.
  toggleAIPanel () {
    const { store } = window
    if (store.rightPanelVisible && store.rightPanelTab === 'ai') {
      store.rightPanelVisible = false
      return
    }
    store.handleOpenAIPanel()
  },

  explainWithAi (txt: string) {
    const { store } = window
    // The delayed submission below can outlive the menu's user gesture.
    if (!store.agentRunning && !store.aiConfigMissing()) {
      const panel: ChatPanel | undefined = refsStatic.get('AIChat')
      requestAgentNotificationPermission(panel?.mode ?? ls.getItem(aiChatModeLsKey))
    }
    store.handleOpenAIPanel()
    // Wait for the lazy panel without submitting the user's current draft.
    setTimeout(() => {
      const panel: ChatPanel | undefined = refsStatic.get('AIChat')
      panel?.submitExplanation(`explain terminal output: ${txt}`)
    }, 1200)
  },

  // Update one entry immutably. Both halves matter:
  // - the store only notifies subscribers on a property write, so mutating the
  //   entry in place leaves the panel rendering what it already had;
  // - the transcript is memo()'d per entry, and a memo() comparison of an entry
  //   that was mutated in place compares the object with itself, so React can
  //   never see the change and the entry stops updating.
  updateAiHistoryEntry (id: DataId, updates: Partial<Omit<ChatEntry, 'id'>>) {
    const { aiChatHistory } = window.store
    const index = aiChatHistory.findIndex(d => d.id === id)
    if (index === -1) {
      return
    }
    const next = [...aiChatHistory]
    next[index] = { ...next[index], ...updates }
    window.store.aiChatHistory = next
  },

  removeAiHistory (id: DataId) {
    const { store } = window
    const index = store.aiChatHistory.findIndex(d => d.id === id)
    if (index === -1) {
      return
    }
    // Reassign instead of splice: the store only notifies subscribers on a
    // property write, so an in-place mutation leaves the panel rendering the
    // list it already had.
    window.store.aiChatHistory = store.aiChatHistory.filter(d => d.id !== id)
  },

  startNewChat: action(function () {
    const { store } = window
    store.currentChatSessionId = uid()
    store.showChatSessions = false
    ls.setItem(lastAiChatSessionIdKey, store.currentChatSessionId)
  }),

  loadChatSession: action(function (sessionId: string) {
    const { store } = window
    store.currentChatSessionId = sessionId
    store.showChatSessions = false
    ls.setItem(lastAiChatSessionIdKey, sessionId)
  }),

  deleteChatSession: action(function (sessionId: string) {
    const { store } = window
    const remaining = store.aiChatHistory.filter(d => d.chatSessionId !== sessionId)
    store.aiChatHistory = remaining
    if (store.currentChatSessionId === sessionId) {
      store.startNewChat()
    }
  }),

  clearAllChatSessions: action(function () {
    const { store } = window
    store.aiChatHistory = []
    store.showChatSessions = false
    store.startNewChat()
  }),

  async compressChatSession (sessionId: string, config?: Partial<AIConfig>): Promise<void> {
    const { store } = window
    if (!sessionId || compressingSessions.has(sessionId)) {
      return
    }
    const sessionEntries = store.aiChatHistory
      .filter(h => h.chatSessionId === sessionId && !h.requestError)
      .sort((a, b) => a.timestamp - b.timestamp)

    // Find the last compress entry
    let lastCompressIndex = -1
    for (let i = sessionEntries.length - 1; i >= 0; i--) {
      if (sessionEntries[i].compressed) {
        lastCompressIndex = i
        break
      }
    }

    // Need at least 2 non-compress entries since the last compress
    if (sessionEntries.length - lastCompressIndex - 1 < 2) {
      return
    }

    if (config === undefined) config = store.activeAIConfig
    if (!config) {
      store.toggleAIConfig()
      return
    }
    const lang = config.languageAI || store.getLangName()
    // Same message list the chat turn would send (including the response of
    // every entry), so the summary describes the conversation the model
    // actually saw.
    const messages = buildSessionMessages({
      history: store.aiChatHistory,
      chatSessionId: sessionId,
      role: appendMandatoryGuardrails((config.roleAI || '') + `;用[${lang}]回复`)
    })

    // The same closing request the agent loop's auto compression sends (see
    // components/ai/ai-compress.ts), so both paths summarize alike.
    if (!messages) return
    messages.push({ role: 'user', content: COMPRESS_SUMMARY_PROMPT })

    // Show the entry before asking for the summary, and fill it in when the
    // answer arrives. The request takes as long as any other AI request (much
    // longer for a nearly full session), and a click that changes nothing on
    // screen for that long reads as "compress did not work".
    const compressedEntry = {
      id: uid(),
      prompt: '*Compressed session summary*',
      response: '*Summarizing the session…*',
      isStreaming: false,
      pending: false,
      sessionId: null,
      chatSessionId: sessionId,
      mode: sessionEntries[sessionEntries.length - 1].mode,
      toolCalls: [],
      ...getAIHistoryConfig(config),
      timestamp: Date.now(),
      compressed: true
    }

    // Append compress entry, preserve existing history. Reassign rather than
    // push for the same reason as removeAiHistory -- the panel has to see the
    // new context size, which is the whole point of compressing.
    store.aiChatHistory = [...store.aiChatHistory, compressedEntry]
    compressingSessions.add(sessionId)

    // Anything short of a usable summary takes the placeholder away again: an
    // empty summary must never replace the conversation, and a half finished
    // one must not look like a result.
    const fail = (msg: string) => {
      store.removeAiHistory(compressedEntry.id)
      return store.onError(new Error(msg))
    }

    try {
      const aiResponse = await window.pre.runGlobalAsync(
        'AIchat',
        COMPRESS_SUMMARY_PROMPT,
        config.modelAI,
        config.roleAI,
        config.baseURLAI,
        config.apiPathAI,
        config.apiKeyAI,
        config.proxyAI,
        false,
        config.authHeaderNameAI,
        messages
      )

      if (aiResponse && aiResponse.error) {
        return fail(aiResponse.error)
      }

      const summary = aiResponse?.response
      if (typeof summary !== 'string' || !summary.trim()) {
        return fail('Compression failed: empty summary from AI')
      }
      store.updateAiHistoryEntry(compressedEntry.id, { response: summary })
    } catch (error) {
      // A rejected bridge call must not leave a placeholder in later prompts.
      store.removeAiHistory(compressedEntry.id)
      throw error
    } finally {
      compressingSessions.delete(sessionId)
    }
  },

  // Auto compression, both modes: ask turns and the agent loop read this flag
  // before every request (see components/ai/ai-compress.ts), and the panel's
  // auto compress popover writes it. Persisted so the choice survives a reload.
  setAiAutoCompress: action(function (val: boolean) {
    const { store } = window
    const on = !!val
    store.aiAutoCompress = on
    ls.setItem(aiAutoCompressLsKey, on ? 'true' : 'false')
  }),

  toggleChatSessions: action(function () {
    const { store } = window
    store.showChatSessions = !store.showChatSessions
  }),

  getChatSessions () {
    const { aiChatHistory } = window.store
    const sessionMap = new Map<string, ChatSession>()
    for (const entry of aiChatHistory) {
      const sid = entry.chatSessionId
      if (!sid) continue
      const session = sessionMap.get(sid)
      if (!session) {
        sessionMap.set(sid, {
          sessionId: sid,
          firstPrompt: entry.prompt || '',
          timestamp: entry.timestamp,
          messageCount: 1,
          entries: [entry]
        })
      } else {
        session.messageCount++
        session.entries.push(entry)
        if (entry.timestamp > session.timestamp) {
          session.timestamp = entry.timestamp
        }
      }
    }
    return Array.from(sessionMap.values()).sort((a, b) => b.timestamp - a.timestamp)
  }
}
