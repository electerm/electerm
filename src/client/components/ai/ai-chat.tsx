import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import type { ChangeEvent, ClipboardEvent, ComponentProps, KeyboardEvent, SyntheticEvent } from 'react'
import { Flex, Input, Segmented, Button, Tag, message, Popover } from 'antd'
import TabSelect from '../footer/tab-select'
import AiChatHistory from './ai-chat-history'
import { startChatRequest } from './ai-chat-request'
import AiChatSessions from './ai-chat-sessions'
import AiContextIndicator from './ai-context-indicator'
import AgentApprovalModeSelect from './agent-approval-mode-select'
import ActiveAIConfigSelect from './active-ai-config-select'
import SwitchLabel from '../common/switch'
import { buildSessionMessages, summarizeContext, getUsageLevel, type AIContextInfo } from './ai-context'
import { appendMandatoryGuardrails } from './ai-guardrails'
import uid from '../../common/uid'
import { saveChatImageTurn } from '../../common/db'
import { errorText } from '../../common/error-text'
import { getAIHistoryConfig, type AIConfig } from './ai-config-props'
import type { ChatEntry } from '../../store/ai-chat'
import type { ChatImageTurn } from '../../types/database'
import {
  SettingOutlined,
  SendOutlined,
  PlusOutlined,
  HistoryOutlined,
  CompressOutlined,
  PaperClipOutlined
} from '@ant-design/icons'
import {
  aiConfigWikiLink,
  aiChatModeLsKey
} from '../../common/constants'
import { getItem, setItem } from '../../common/safe-local-storage.ts'
import { requestAgentNotificationPermission } from '../../common/ai-feature'
import HelpIcon from '../common/help-icon'
import { refsStatic } from '../common/ref'
import {
  readAttachment,
  attachmentImageType,
  MAX_ATTACHMENT_TOTAL_SIZE,
  MAX_IMAGE_TOTAL_SIZE,
  buildAttachmentsBlock,
  formatSize,
  type DraftAttachment
} from './ai-attachments'
import './ai.styl'

const { TextArea } = Input
const MAX_HISTORY = 500

export interface AIChatProps extends ComponentProps<typeof TabSelect> {
  aiChatHistory: readonly ChatEntry[]
  activeAIConfig: AIConfig | undefined
  rightPanelTab: string
  agentRunning: boolean
  aiContextInfo: AIContextInfo | null
  aiAutoCompress: boolean
  currentChatSessionId: string
  showChatSessions: boolean
}

interface Submission {
  prompt: string
  attachments?: readonly DraftAttachment[]
  event?: SyntheticEvent
  fromComposer?: boolean
}

type PastedImages = Map<string, Promise<string | void>>

// A tag can be removed before the temporary file finishes writing.
function discardPastedImages (images: PastedImages, ids: Iterable<string> = images.keys()) {
  for (const id of ids) {
    const pending = images.get(id)
    images.delete(id)
    pending?.then(tempImage => {
      if (tempImage) window.pre.runGlobalAsync('discardChatImage', tempImage).catch(window.store.onError)
    })
  }
}

export default function AIChat (props: AIChatProps) {
  const [prompt, setPrompt] = useState('')
  const [compressing, setCompressing] = useState(false)
  const [savingImages, setSavingImages] = useState(false)
  const savingRef = useRef(false)
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const pastedImages = useRef<PastedImages>(new Map())
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<globalThis.HTMLInputElement>(null)
  const [mode, setMode] = useState(() => getItem(aiChatModeLsKey) || 'ask')
  const isAgent = mode === 'agent'
  const autoCompress = !!props.aiAutoCompress
  const emptyDraft = !prompt && !attachments.length
  const submitDisabled = savingImages || attachments.some(a => a.loading) || (isAgent && props.agentRunning)

  const currentChatSessionId = props.currentChatSessionId || ''

  useEffect(() => {
    const images = pastedImages.current
    return () => discardPastedImages(images)
  }, [])

  useEffect(() => {
    if (!window.store.currentChatSessionId && props.rightPanelTab === 'ai') {
      window.store.startNewChat()
    }
  }, [currentChatSessionId, props.rightPanelTab])

  // Memoized on purpose: `prompt` lives in this component's state, so every
  // keystroke re-renders it. `AIChatHistory` is memo()'d, and a fresh array on
  // each keystroke defeated that -- which also meant its scroll-to-bottom
  // layout effect re-ran while typing, yanking the view down mid-scroll.
  // Entries are updated immutably, so a new array identity really does mean
  // the transcript changed.
  const sessionHistory = useMemo(
    () => (props.aiChatHistory || []).filter(
      h => h.chatSessionId === currentChatSessionId
    ),
    [props.aiChatHistory, currentChatSessionId]
  )

  const config: Partial<AIConfig> = props.activeAIConfig || {}

  // Size of the context the *next* message will carry: every entry of this
  // session, from the last compression onwards, built by the same helper the
  // sender uses. While an agent loop is running its own, much larger, figure
  // is published to the store (tool schemas and tool results included) and
  // takes precedence.
  const sessionContextInfo = useMemo(() => {
    if (!currentChatSessionId) {
      return null
    }
    const lang = config.languageAI || window.store.getLangName()
    const role = appendMandatoryGuardrails(
      (config.roleAI || '') + `;用[${lang}]回复`
    )
    const messages = buildSessionMessages({
      history: props.aiChatHistory,
      chatSessionId: currentChatSessionId,
      role
    })
    if (!messages || messages.length < 2) {
      return null
    }
    return summarizeContext(messages, {
      model: config.modelAI,
      contextLength: config.contextLengthAI
    })
  }, [
    props.aiChatHistory,
    // length as well as identity: sending a message pushes onto the existing
    // array, so the reference alone would not change
    props.aiChatHistory.length,
    currentChatSessionId,
    config.roleAI,
    config.languageAI,
    config.modelAI,
    config.contextLengthAI
  ])

  const contextInfo = props.aiContextInfo || sessionContextInfo
  const contextLevel = getUsageLevel(contextInfo && contextInfo.percent)

  function handlePromptChange (e: ChangeEvent<globalThis.HTMLTextAreaElement>) {
    setPrompt(e.target.value)
  }

  function handleModeChange (val: string) {
    const m = val === 'Ask' ? 'ask' : 'agent'
    setItem(aiChatModeLsKey, m)
    setMode(m)
  }

  const e = window.translate

  function handlePaste (evt: ClipboardEvent<globalThis.HTMLTextAreaElement>) {
    const images = Array.from(evt.clipboardData.files).filter(attachmentImageType)
    if (!images.length) return
    evt.preventDefault()
    handleFiles(images, true)
  }

  function handleFiles (files: ArrayLike<File> | null, pasted = false) {
    if (!files || savingRef.current) return
    const next = [...attachments]
    for (const file of Array.from(files)) {
      if (!pasted && next.some(a => a.name === file.name && a.size === file.size)) continue
      const imageType = attachmentImageType(file)
      const limit = imageType ? MAX_IMAGE_TOTAL_SIZE : MAX_ATTACHMENT_TOTAL_SIZE
      const sameKind = next.filter(a => Boolean(a.imageType) === Boolean(imageType))
      const total = sameKind.reduce((sum, a) => sum + a.size, file.size)
      if (total > limit) {
        message.error(`${imageType ? 'Image' : 'Text'} attachments can total up to ${formatSize(limit)} per message.`)
        continue
      }
      const id = uid()
      const name = pasted ? `pasted-${id}.${imageType.slice(6)}` : file.name
      const item = { id, name, size: file.size, imageType, loading: true }
      next.push(item)
      const pending = readAttachment(file, imageType, pasted).then(data => {
        setAttachments(arr => arr.map(a => a.id === id ? { ...a, ...data, loading: false } : a))
        return data.tempImage
      }).catch((error: unknown) => {
        pastedImages.current.delete(id)
        setAttachments(arr => arr.filter(a => a.id !== id))
        message.error(`${file.name}: ${errorText(error)}`)
      })
      if (pasted) pastedImages.current.set(id, pending)
    }
    const added = next.slice(attachments.length)
    if (added.length) setAttachments(arr => arr.concat(added))
  }

  const submitMessage = useCallback(async function ({ prompt, attachments = [], event, fromComposer }: Submission) {
    const { store } = window
    const missingConfig = store.aiConfigMissing()
    if (missingConfig || savingRef.current || (fromComposer && submitDisabled) || (isAgent && store.agentRunning)) {
      if (fromComposer && missingConfig) store.toggleAIConfig()
      // Explain with AI already opened setup if needed. Keep the selection
      // for a later send only when it won't overwrite or join another draft.
      if (!fromComposer && emptyDraft) setPrompt(prompt)
      return
    }
    if (!prompt.trim() && !attachments.length) return

    // Browsers need a user gesture, before any attachment saves or AI calls.
    if (event?.isTrusted) requestAgentNotificationPermission(mode)
    if (!store.currentChatSessionId) store.startNewChat()
    store.showChatSessions = false
    const requestConfig = { ...store.activeAIConfig }
    const chatId = uid()
    const block = buildAttachmentsBlock(attachments)
    const promptWithAttachments = block
      ? (prompt.trim() ? prompt + '\n\n' + block : block)
      : prompt
    let chatEntry: ChatEntry & ChatImageTurn = {
      prompt,
      promptWithAttachments,
      attachments: attachments.map(({ name, size, truncated, dataUrl, tempImage }) => ({
        name, size, truncated, dataUrl, tempImage
      })),
      response: '',
      isStreaming: false,
      sessionId: null,
      chatSessionId: store.currentChatSessionId,
      mode,
      toolCalls: [],
      ...getAIHistoryConfig(requestConfig),
      timestamp: Date.now(),
      id: chatId
    }

    if (attachments.some(a => a.dataUrl || a.tempImage)) {
      savingRef.current = true
      setSavingImages(true)
      try {
        chatEntry = await saveChatImageTurn(chatEntry)
        if (chatEntry.chatSessionId !== store.currentChatSessionId || (isAgent && store.agentRunning)) {
          await window.pre.runGlobalAsync('dbAction', 'aiChatHistory', 'remove', { _id: chatEntry.id })
          return
        }
      } catch (error) {
        store.onError(error)
        return
      } finally {
        savingRef.current = false
        setSavingImages(false)
      }
    }
    // Reassign rather than push: the store only notifies on a property write,
    // and the transcript is keyed off the array identity.
    store.aiChatHistory = [...store.aiChatHistory, chatEntry].slice(-MAX_HISTORY)
    if (fromComposer) {
      setPrompt('')
      discardPastedImages(pastedImages.current)
      setAttachments([])
    }
    startChatRequest(chatEntry, requestConfig)
  }, [mode, submitDisabled, emptyDraft])

  function handleSubmit (event: SyntheticEvent) {
    return submitMessage({ prompt, attachments, event, fromComposer: true })
  }

  function renderHistory () {
    if (props.showChatSessions) {
      return (
        <AiChatSessions
          sessions={window.store.getChatSessions()}
          currentChatSessionId={currentChatSessionId}
          onLoadSession={(sid) => window.store.loadChatSession(sid)}
          onDeleteSession={(sid) => window.store.deleteChatSession(sid)}
          onClearAll={() => window.store.clearAllChatSessions()}
        />
      )
    }
    return (
      <AiChatHistory
        history={sessionHistory}
        isAgent={isAgent}
        agentRunning={props.agentRunning}
      />
    )
  }

  function toggleConfig () {
    window.store.toggleAIConfig()
  }

  function handleNewChat () {
    window.store.startNewChat()
  }

  async function handleCompressSession () {
    setCompressing(true)
    try {
      await window.store.compressChatSession(currentChatSessionId)
    } finally {
      setCompressing(false)
    }
  }

  function handleAutoCompressChange (val: boolean) {
    window.store.setAiAutoCompress(val)
  }

  // The toolbar button is the auto compress button: the popover behind it holds
  // the persistent toggle plus the manual compress action, so one button covers
  // both "keep this session small for me" and "compact it right now".
  function renderAutoCompressPopover () {
    return (
      <div className='ai-auto-compress-popover'>
        <Flex align='center' justify='space-between' gap={12}>
          <span className='ai-auto-compress-label'>{e('autoCompress')}</span>
          <SwitchLabel
            checked={autoCompress}
            onChange={handleAutoCompressChange}
            size='small'
          />
        </Flex>
        <hr />
        <Flex vertical gap={4} align='flex-start'>
          <Button
            size='small'
            icon={<CompressOutlined />}
            onClick={handleCompressSession}
            loading={compressing}
            disabled={sessionHistory.length < 2}
            type={contextLevel === 'warn' || contextLevel === 'danger' ? 'primary' : 'default'}
          >
            {e('compress')}
          </Button>
        </Flex>
      </div>
    )
  }

  function handleShowHistory () {
    window.store.toggleChatSessions()
  }

  function renderTabSelect () {
    if (isAgent) {
      return null
    }
    return (
      <TabSelect
        selectedTabIds={props.selectedTabIds}
        tabs={props.tabs}
        activeTabId={props.activeTabId}
      />
    )
  }

  useEffect(() => {
    refsStatic.add('AIChat', {
      mode,
      setPrompt,
      submitExplanation: prompt => submitMessage({ prompt })
    })
    return () => {
      refsStatic.remove('AIChat')
    }
  }, [submitMessage, mode])

  if (props.rightPanelTab !== 'ai') {
    return null
  }

  const handleKeyPress = (evt: KeyboardEvent<globalThis.HTMLTextAreaElement>) => {
    if (!evt.shiftKey) {
      evt.preventDefault()
      handleSubmit(evt)
    }
  }
  return (
    <Flex
      vertical
      className={'ai-chat-container' + (dragOver ? ' ai-attachment-dragover' : '')}
      onDragOver={(evt) => {
        evt.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(evt) => {
        setDragOver(false)
        if (!evt.dataTransfer.files.length) {
          return
        }
        evt.preventDefault()
        handleFiles(evt.dataTransfer.files)
      }}
    >
      <Flex className='ai-chat-history' flex='auto'>
        {renderHistory()}
      </Flex>

      <Flex vertical className='ai-chat-input'>
        <div className='ai-chat-composer'>
          <AiContextIndicator info={contextInfo} />
          {attachments.length > 0 && (
            <Flex wrap='wrap' gap={4} className='ai-chat-attachments'>
              {attachments.map(a => (
                <Tag
                  key={a.id}
                  closable={!savingImages}
                  onClose={() => {
                    discardPastedImages(pastedImages.current, [a.id])
                    setAttachments(arr => arr.filter(x => x.id !== a.id))
                  }}
                  title={`${a.name} (${formatSize(a.size)})`}
                >
                  <PaperClipOutlined />
                  <span className='ai-attachment-name'>{a.name}</span>
                </Tag>
              ))}
            </Flex>
          )}
          <TextArea
            data-native-paste
            readOnly={savingImages}
            value={prompt}
            onChange={handlePromptChange}
            onPaste={handlePaste}
            onPressEnter={handleKeyPress}
            aria-label='Chat message'
            placeholder={isAgent ? 'Describe a task for the agent…' : 'Ask about your terminal…'}
            variant='borderless'
            autoSize={{ minRows: 2, maxRows: 10 }}
            className='ai-chat-textarea'
          />
          <Flex className='ai-chat-terminals' align='flex-end' gap={8}>
            <Flex align='center' gap={4} wrap='wrap' className='ai-chat-controls'>
              <Segmented
                disabled={savingImages}
                options={['Ask', 'Agent']}
                value={mode === 'ask' ? 'Ask' : 'Agent'}
                onChange={handleModeChange}
                size='small'
              />
              {isAgent && <AgentApprovalModeSelect size='small' variant='borderless' />}
              {renderTabSelect()}
              <Button
                type='text'
                size='small'
                aria-label='Attach images or text files'
                title='Attach images or text files'
                icon={<PaperClipOutlined />}
                onClick={() => fileInputRef.current?.click()}
              />
            </Flex>
            <Button
              type='primary'
              shape='circle'
              aria-label='Send message'
              title={isAgent && props.agentRunning ? 'Agent is running, please wait' : 'Enter to send, Shift+Enter for new line'}
              icon={<SendOutlined />}
              disabled={submitDisabled}
              onClick={handleSubmit}
            />
          </Flex>
        </div>
        <input
          type='file'
          multiple
          ref={fileInputRef}
          style={{ display: 'none' }}
          onChange={(evt) => {
            handleFiles(evt.target.files)
            evt.target.value = ''
          }}
        />
        <Flex className='ai-chat-footer' align='center' gap={4}>
          <Flex className='ai-chat-config-controls' align='center' gap={2}>
            <ActiveAIConfigSelect
              className='ai-chat-config-select'
              size='small'
              variant='borderless'
              placement='topLeft'
            />
            <Button
              type='text'
              size='small'
              aria-label={e('settings')}
              title={e('settings')}
              icon={<SettingOutlined />}
              onClick={toggleConfig}
              className='toggle-ai-setting-icon'
            />
            <HelpIcon link={aiConfigWikiLink} />
          </Flex>
          <Flex className='ai-chat-toolbar' align='center' gap={2}>
            <Button
              type='text'
              size='small'
              icon={<PlusOutlined />}
              aria-label={e('new')}
              title={e('new')}
              onClick={handleNewChat}
              className='new-chat-btn'
            />
            <Button
              type='text'
              size='small'
              icon={<HistoryOutlined />}
              aria-label={e('history')}
              aria-pressed={props.showChatSessions}
              title={e('history')}
              onClick={handleShowHistory}
            />
            <Popover
              content={renderAutoCompressPopover()}
              trigger='click'
              placement='topRight'
            >
              <Button
                type='text'
                size='small'
                icon={<CompressOutlined />}
                aria-label={e('autoCompress')}
                title={e('autoCompress')}
                className={autoCompress ? 'ai-auto-compress-on' : undefined}
                danger={!autoCompress && contextLevel === 'danger'}
              />
            </Popover>
          </Flex>
        </Flex>
      </Flex>
      {window.et.AIDisclamer && (
        <div className='ai-disclamer mg1t'>{window.et.AIDisclamer}</div>
      )}
    </Flex>
  )
}
