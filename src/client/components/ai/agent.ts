import { agentTools, executeToolCall } from './agent-tools'
import { appendMandatoryGuardrails } from './ai-guardrails'
import { redactCredential } from './agent-redaction'
import { buildAgentMessages, summarizeContext, CONTEXT_DANGER_PERCENT, type AIMessage } from './ai-context'
import {
  shouldAutoCompress,
  canCompact,
  applySummary
} from './ai-auto-compress'
import {
  autoCompressEnabled,
  summarizeMessages,
  autoCompressSession
} from './ai-compress'
import { showDesktopNotification } from '../../common/desktop-notification'
import uid from '../../common/uid'
import type { AgentToolCall, ChatEntry } from '../../store/ai-chat'
import type { AIUsage } from '../../types/ipc'
import type { AIConfig } from './ai-config-props'

export interface AgentRun {
  current?: boolean
  approvalController?: AbortController | null
  requestId?: string | null
  onAnswered?: () => void
}

// A summary request that failed (provider hiccup, rate limit) must not be
// retried on every following iteration -- that would turn a full window into a
// call per tool result. Only try again once the estimate has grown by this
// share of the window.
const AUTO_COMPRESS_RETRY_GROWTH_PERCENT = 5

// Which loop currently owns `store.agentRunning`. A stopped run keeps
// unwinding for a moment (its last request has to settle), and it must not
// clear the flag of a run the user started in the meantime.
let activeRunId: string | null = null

function buildAgentSystemPrompt (config: Partial<AIConfig>) {
  const lang = config.languageAI || window.store.getLangName()
  const baseRole = config.roleAI || 'You are a helpful assistant.'
  return appendMandatoryGuardrails(`${baseRole}

You are operating inside electerm, a terminal/SSH client. You have access to tools that let you:
- Run commands in terminal tabs and read their output
- Open new terminal tabs (local or SSH)
- Manage bookmarks (create, list, edit, delete, open connections)
- Export a filtered subset of bookmarks to a file (the user confirms it in a panel, and bookmark credentials are never returned to you)
- Create custom color themes with add_theme and reusable quick commands with add_quick_command. Only apply a new theme or execute saved commands if the user asks.
- Change electerm preferences with list_settings and update_setting.
- Switch between tabs
- Transfer files via SFTP (upload, download, list, read, delete remote files)

When the user asks you to perform terminal operations, use the available tools.
Always explain what you are doing before executing commands.
If a command produces errors, analyze the output and try to fix the issue.
Prefer using the active terminal unless the user specifies otherwise.
For SSH connections, prefer using open_tab to connect directly, or create a bookmark with add_bookmark and open it with open_bookmark if the user wants to save the connection.
For edits scoped to a folder, use list_bookmark_groups to resolve its members, then pass their IDs to list_bookmarks to check their types. Use edit_bookmark once per matching ID with its direct parent groupId and only the requested changes.
Only delete bookmarks when explicitly requested. Use delete_bookmarks once with the requested filters, e.g. {"groupId":"default"} for direct members of the default category or {"type":"rdp"} for all RDP bookmarks. Resolve other categories with list_bookmark_groups. Combine filters to narrow the selection and ask if the scope is ambiguous.
To export bookmarks, call export_bookmarks once with a filter object (for example type "ssh" plus hasPrivateKey true for "all SSH bookmarks that use a private key") and tell the user the panel is open. Never ask the user to paste a password or private key, and never expect a tool to hand you one.
For electerm settings, look up the requested key with list_settings, then match the user's intent using the returned labels, behavior descriptions and attributes. Pass the selected value to update_setting. If the choices leave the user's intent unclear, ask a focused question. The interface language key is language. Report any required reload or restart. Only change electerm settings through these tools.
For file transfers, use the sftp_upload and sftp_download tools. The tab must be an SSH/FTP connection with SFTP initialized.

Reply in ${lang} language.`)
}

function updateChatEntry (chatEntry: ChatEntry, updates: Partial<Omit<ChatEntry, 'id'>>) {
  window.store.updateAiHistoryEntry(chatEntry.id, updates)
}

function agentReplyText (content: Extract<AIMessage, { role: 'assistant' }>['content']) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(part => {
    if (typeof part === 'string') return part
    if (part?.type !== 'text' && part?.type !== 'output_text') return ''
    return typeof part.text === 'string' ? part.text : ''
  }).join('')
}

function notifyAgentCompletion ({ id, chatSessionId }: ChatEntry) {
  const { store } = window
  const { agentCompletionNotification, agentNotificationSound } = store.config
  if (agentCompletionNotification === false || document.hasFocus()) return
  const hasReply = () => store.aiChatHistory.some(entry => entry.id === id)
  if (!hasReply()) return
  // Keep prompts, replies and terminal output off the lock screen.
  showDesktopNotification({
    body: window.translate('agentReplyReady'),
    silent: agentNotificationSound === false
  }, () => {
    if (!hasReply()) return
    store.handleOpenAIPanel()
    store.loadChatSession(chatSessionId)
  })
}

async function callBackendAIchatWithTools (messages: AIMessage[], config: Partial<AIConfig>, requestId: string) {
  return window.pre.runGlobalAsync(
    'AIchatWithTools',
    messages,
    config.modelAI,
    config.baseURLAI,
    config.apiPathAI,
    config.apiKeyAI,
    config.proxyAI,
    agentTools,
    config.authHeaderNameAI,
    // `format` stays undefined (the main process detects it); `requestId` is
    // the last argument so that exact request can be cancelled on stop.
    undefined,
    requestId
  )
}

// Publish the size of the context the agent is carrying so the panel can show
// it. An agent request is not just the conversation: it also carries every
// tool schema, and each iteration appends the tool results, which is what
// actually fills the window. `usage` is the provider's own count for the
// previous request and is kept for comparison -- the estimate is what the
// *next* request will cost, so that is the number on display.
function publishContext (messages: AIMessage[], config: Partial<AIConfig>, usage: AIUsage | null) {
  const info = summarizeContext(messages, {
    model: config.modelAI,
    contextLength: config.contextLengthAI,
    tools: agentTools
  })
  if (usage && usage.promptTokens) {
    info.measuredTokens = usage.promptTokens
  }
  window.store.aiContextInfo = info
}

export async function runAgentLoop (
  chatEntry: ChatEntry,
  config: Partial<AIConfig>,
  abortRef: AgentRun | null | undefined,
  setIsStreaming: (streaming: boolean) => void,
  conversationMessages: readonly AIMessage[] | null = null
) {
  const runId = uid()
  activeRunId = runId
  window.store.agentRunning = true
  const approvalController = new AbortController()
  if (abortRef) abortRef.approvalController = approvalController
  const isAborted = () => approvalController.signal.aborted || !!abortRef?.current
  // Auto compression bookkeeping, read by the finally block as well: how many
  // times this run compacted itself, whether it failed on the way, and the
  // size at the last summary attempt (AUTO_COMPRESS_RETRY_GROWTH_PERCENT)
  let autoCompressCount = 0
  let autoCompressAttemptTokens = 0
  let runErrored = false
  try {
    const messages = buildAgentMessages({
      systemPrompt: buildAgentSystemPrompt(config),
      conversationMessages,
      prompt: chatEntry.promptWithAttachments || chatEntry.prompt
    })
    const toolCallsLog: AgentToolCall[] = []
    let accumulatedContent = ''
    let lastUsage: AIUsage | null = null

    const markStopped = () => {
      setIsStreaming(false)
      updateChatEntry(chatEntry, {
        response: accumulatedContent + `\n\n*(${window.translate('stopped')})*`
      })
    }

    setIsStreaming(true)
    updateChatEntry(chatEntry, {
      toolCalls: [],
      response: ''
    })

    for (let iteration = 0; !isAborted(); iteration++) {
      publishContext(messages, config, lastUsage)

      // Auto compression, when the popover toggle is on: the request about to
      // go out carries the whole conversation plus a tool result per step, and
      // past ~90% of the window the provider rejects it outright. Replacing the
      // conversation with a summary first keeps the run alive; the stored
      // session is compacted at the end (autoCompressSession), because that is
      // what the next turn starts from.
      const info = window.store.aiContextInfo
      // A failed summary is only worth retrying once the context has grown by
      // this much -- but never more than the trigger itself, or a threshold
      // below it would let the retry floor decide when to compress.
      const growthPercent = Math.min(
        AUTO_COMPRESS_RETRY_GROWTH_PERCENT,
        CONTEXT_DANGER_PERCENT
      )
      const grewEnough = info &&
        info.tokens - autoCompressAttemptTokens >=
          (info.windowSize || 0) * growthPercent / 100
      // The first request must carry the actual image even if older turns
      // need summarizing before the agent can answer.
      const pendingImage = iteration === 0 && Array.isArray(messages.at(-1)?.content)
        ? messages.at(-1)
        : null
      const context = pendingImage ? messages.slice(0, -1) : messages
      if (
        autoCompressEnabled() &&
        canCompact(context) &&
        shouldAutoCompress(info) &&
        grewEnough
      ) {
        autoCompressAttemptTokens = info.tokens
        // Shown before the request rather than after: summarizing a nearly full
        // window takes a while, and this badge is the only sign of why the run
        // is waiting. Taken back if the summary comes back unusable.
        updateChatEntry(chatEntry, { autoCompressCount: autoCompressCount + 1 })
        const summary = await summarizeMessages(context, config)
        if (isAborted()) {
          markStopped()
          return
        }
        if (summary) {
          applySummary(messages, summary)
          if (pendingImage) messages.push(pendingImage)
          autoCompressCount++
          lastUsage = null
          publishContext(messages, config, null)
        } else {
          updateChatEntry(chatEntry, { autoCompressCount })
        }
      }

      const requestId = uid()
      if (abortRef) {
        abortRef.requestId = requestId
      }
      const result = await callBackendAIchatWithTools(messages, config, requestId)
      if (abortRef && abortRef.requestId === requestId) {
        abortRef.requestId = null
      }

      // Re-check after the await, before anything from the answer is used:
      // stopping cancels the request, and neither the partial answer nor the
      // resulting error belongs in the transcript.
      if (isAborted()) {
        markStopped()
        return
      }

      if (result.usage) {
        lastUsage = result.usage
      }

      if (result.error) {
        runErrored = true
        if (!iteration && (chatEntry.requestError || conversationMessages?.some(m => Array.isArray(m.content)))) {
          throw new Error(result.error)
        }
        setIsStreaming(false)
        updateChatEntry(chatEntry, {
          response: accumulatedContent + `\n\n**Error:** ${result.error}`
        })
        return
      }

      const assistantMessage = result.message
      if (!assistantMessage) {
        runErrored = true
        setIsStreaming(false)
        updateChatEntry(chatEntry, {
          response: accumulatedContent || 'No response from AI.'
        })
        return
      }

      messages.push(assistantMessage)
      publishContext(messages, config, lastUsage)

      const separator = accumulatedContent ? '\n\n' : ''
      if (!assistantMessage.tool_calls?.length) {
        // Keep the full text for conversation context. The transcript folds the
        // earlier narration only when the provider actually sends a final answer.
        const finalText = agentReplyText(assistantMessage.content)
        const hasAnswer = !!finalText.trim()
        if (abortRef?.onAnswered && !hasAnswer) {
          runErrored = true
          throw new Error('The provider finished without an answer.')
        }
        setIsStreaming(false)
        updateChatEntry(chatEntry, {
          response: finalText ? accumulatedContent + separator + finalText : accumulatedContent,
          finalResponseStart: finalText ? accumulatedContent.length + separator.length : 0
        })
        abortRef?.onAnswered?.()
        if (hasAnswer) notifyAgentCompletion(chatEntry)
        return
      }

      if (assistantMessage.content) {
        accumulatedContent += separator + assistantMessage.content
        updateChatEntry(chatEntry, { response: accumulatedContent })
      }

      for (const toolCall of assistantMessage.tool_calls) {
        if (isAborted()) {
          markStopped()
          return
        }

        const name = toolCall.function.name
        const index = toolCallsLog.length
        let args: unknown = {}
        // A fresh object lets the memoized card see each status change.
        const record = (status: AgentToolCall['status'], result: AgentToolCall['result'] = null) => {
          const visibleArgs: AgentToolCall['args'] = JSON.parse(JSON.stringify(args, redactCredential))
          toolCallsLog[index] = { id: toolCall.id, name, args: visibleArgs, status, result }
          updateChatEntry(chatEntry, { toolCalls: [...toolCallsLog], requestError: '' })
        }
        try {
          args = JSON.parse(toolCall.function.arguments || '{}')
        } catch {
          // The argument string did not parse, so the reply was cut off or
          // garbled. Running the tool with `{}` would execute something the
          // model never asked for, so report it back and let it retry.
          const errorText = 'Invalid tool arguments JSON'
          record('error', errorText)
          messages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: errorText
          })
          continue
        }

        let result: string | null
        try {
          result = await executeToolCall(name, args, {
            signal: approvalController.signal,
            onStart: resolvedArgs => {
              args = resolvedArgs
              record('running')
            }
          })
          if (result === null) {
            approvalController.abort()
            record('stopped')
            markStopped()
            return
          }
          record('completed', result)
        } catch (err) {
          result = err && typeof err === 'object' && 'message' in err
            ? String(err.message)
            : String(err)
          record('error', result)
        }
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: result
        })
      }
    }

    markStopped()
  } finally {
    if (abortRef) {
      abortRef.requestId = null
      abortRef.approvalController = null
    }
    // Only the run that still owns the flag may clear it -- a stopped run
    // unwinds a moment later and must not unlock a newer one.
    const ownsRun = activeRunId === runId
    if (ownsRun) {
      activeRunId = null
      window.store.agentRunning = false
      // hand the panel back to the session based estimate: tool results are not
      // carried into the next turn, so the agent figure stops being meaningful
      window.store.aiContextInfo = null
    }
    // A run that compacted its live conversation leaves the stored session
    // untouched, so the next turn would start from the full history again and
    // pay for another summary. Compact the session as well -- once, after the
    // run, when the turns it summarizes are complete. Skipped for a stopped or
    // failed run: those transcripts are not a conversation worth keeping.
    if (ownsRun && autoCompressCount > 0 && !runErrored && !isAborted()) {
      await autoCompressSession(chatEntry.chatSessionId, config)
    }
  }
}

// Stop the running agent loop, called by the panel's stop button.
//
// The loop itself only looks at `abortRef` between iterations, so on its own
// that flag does nothing while a request is in flight -- and the panel keeps
// the composer locked for as long as the provider takes to answer (which is
// forever if it never does, these requests carry no timeout). So this also
// cancels the in-flight request and releases the composer right away; the loop
// then unwinds on its own and marks the entry as stopped.
export async function stopAgentRun (abortRef?: AgentRun | null) {
  if (abortRef) {
    abortRef.current = true
    abortRef.approvalController?.abort()
  }
  const requestId = abortRef && abortRef.requestId
  if (abortRef) {
    abortRef.requestId = null
  }
  activeRunId = null
  window.store.agentRunning = false
  window.store.aiContextInfo = null
  if (requestId) {
    try {
      await window.pre.runGlobalAsync('abortAIRequest', requestId)
    } catch (error) {
      console.error('Error aborting agent request:', error)
    }
  }
}
