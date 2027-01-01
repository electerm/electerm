import { isValidElement, useState, useEffect, useRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  CloseOutlined
} from '@ant-design/icons'
import classnames from 'classnames'
import generateId from '../../common/uid'
import { messageIcons } from '../../common/icon-helpers.tsx'
import './message.styl'

type MessageType = keyof typeof messageIcons

interface MessageOptions {
  content: ReactNode
  key?: string
  duration?: number
  type?: MessageType
  onClose?: () => void
}

interface ActiveMessage extends MessageOptions {
  id: string
  type: MessageType
  duration: number
  timestamp: number
}

type MessageInput = ReactNode | MessageOptions
type MessageObserver = (messages: ActiveMessage[]) => void

let messageContainerRoot: Root | null = null
const messageObservers: MessageObserver[] = []

const subscribe = (onUpdate: MessageObserver) => {
  messageObservers.push(onUpdate)
  return () => {
    const index = messageObservers.indexOf(onUpdate)
    if (index > -1) messageObservers.splice(index, 1)
  }
}

const notify = (messages: ActiveMessage[]) => {
  messageObservers.forEach(onUpdate => onUpdate([...messages]))
}

let activeMessages: ActiveMessage[] = []

function MessageItem ({ id, type, content, duration, onRemove, timestamp }: ActiveMessage & { onRemove: () => void }) {
  const timeoutIdRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (duration !== 0) {
      const timer = setTimeout(onRemove, duration * 1000)
      timeoutIdRef.current = timer
      return () => {
        if (timeoutIdRef.current !== null) clearTimeout(timeoutIdRef.current)
        timeoutIdRef.current = null
      }
    }
  }, [duration, onRemove, timestamp])

  const handleMouseEnter = () => {
    if (timeoutIdRef.current) {
      clearTimeout(timeoutIdRef.current)
      timeoutIdRef.current = null
    }
  }

  const handleMouseLeave = () => {
    if (duration !== 0) {
      const timer = setTimeout(onRemove, duration * 1000)
      timeoutIdRef.current = timer
    }
  }

  return (
    <div
      className={classnames('message-item', type)}
      id={`message-${id}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className='message-content-wrap'>
        {messageIcons[type]}
        <div className='message-content'>{content}</div>
        <CloseOutlined className='message-close' onClick={onRemove} />
      </div>
    </div>
  )
}

function MessageContainer () {
  const [messages, setMessages] = useState(activeMessages)

  useEffect(() => {
    return subscribe(setMessages)
  }, [])

  const removeMessage = (id: string, onClose?: () => void) => {
    activeMessages = activeMessages.filter(m => m.id !== id)
    notify(activeMessages)
    if (typeof onClose === 'function') {
      onClose()
    }
  }

  return (
    <div className='message-container'>
      {messages.map(msg => {
        const { key, ...props } = msg
        return (
          <MessageItem key={msg.id} {...props} onRemove={() => removeMessage(msg.id, msg.onClose)} />
        )
      })}
    </div>
  )
}

const init = () => {
  if (messageContainerRoot || typeof document === 'undefined') return
  const div = document.createElement('div')
  div.id = 'message-root'
  document.body.appendChild(div)
  messageContainerRoot = createRoot(div)
  messageContainerRoot.render(<MessageContainer />)
}

function isMessageOptions (input: MessageInput): input is MessageOptions {
  return typeof input === 'object' && input !== null && !isValidElement(input) && 'content' in input
}

const addMessage = (type: MessageType, content: MessageInput, duration = 3) => {
  const config = isMessageOptions(content) ? content : { content }
  init()
  const id = config.key || generateId()
  const existingIndex = activeMessages.findIndex(m => m.id === id)
  const newMessage: ActiveMessage = {
    duration,
    ...config,
    type: config.type || type,
    id,
    timestamp: Date.now()
  }
  if (existingIndex > -1) {
    activeMessages[existingIndex] = newMessage
  } else {
    activeMessages = [...activeMessages, newMessage]
  }
  notify(activeMessages)
  return {
    id,
    destroy: () => {
      activeMessages = activeMessages.filter(m => m.id !== id)
      notify(activeMessages)
    }
  }
}

const message = {
  info: (content: MessageInput, duration?: number) => addMessage('info', content, duration),
  success: (content: MessageInput, duration?: number) => addMessage('success', content, duration),
  warning: (content: MessageInput, duration?: number) => addMessage('warning', content, duration),
  error: (content: MessageInput, duration?: number) => addMessage('error', content, duration),
  destroy: () => {
    activeMessages = []
    notify(activeMessages)
  }
}

export default message
