import { isValidElement, useState, useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { CloseOutlined, CopyOutlined } from '@ant-design/icons'
import classnames from 'classnames'
import generateId from '../../common/uid'
import { messageIcons } from '../../common/icon-helpers.tsx'
import { copy } from '../../common/clipboard'
import './notification.styl'

type NotificationType = keyof typeof messageIcons

interface NotificationOptions {
  key?: string
  message?: ReactNode
  description?: ReactNode
  duration?: number
}

interface ActiveNotification extends NotificationOptions {
  type: NotificationType
  key: string
  descriptions: ReactNode[]
  count?: number
}

interface NotificationItemProps extends Omit<ActiveNotification, 'key' | 'description'> {
  onClose: () => void
}

const notifications: ActiveNotification[] = []
const NOTIFICATION_EVENT = 'notification-update'

function getTextFromReactChildren (children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children)
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return getTextFromReactChildren(children.props.children)
  }
  if (Array.isArray(children)) {
    return children.map(getTextFromReactChildren).join('\n')
  }
  return ''
}

function addNotification (type: NotificationType, options: NotificationOptions) {
  const notif: ActiveNotification = {
    ...options,
    type,
    key: options.key || generateId(),
    descriptions: options.description ? [options.description] : []
  }
  if (notif.type === 'error') {
    const messageText = getTextFromReactChildren(notif.message)
    const existingIndex = notifications.findIndex(n =>
      n.type === 'error' &&
      getTextFromReactChildren(n.message) === messageText
    )
    if (existingIndex > -1) {
      const existing = notifications[existingIndex]
      existing.count = (existing.count || 1) + 1
      existing.descriptions.push(notif.description)
      window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT))
      return
    }
    notif.count = 1
  }
  notifications.push(notif)
  window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT))
}

function removeNotification (key: string) {
  const index = notifications.findIndex(n => n.key === key)
  if (index > -1) {
    notifications.splice(index, 1)
    window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT))
  }
}

export const notification = {
  success: (options: NotificationOptions) => addNotification('success', options),
  error: (options: NotificationOptions) => addNotification('error', options),
  warning: (options: NotificationOptions) => addNotification('warning', options),
  info: (options: NotificationOptions) => addNotification('info', options),
  destroy: (key?: string) => {
    if (key) {
      removeNotification(key)
    } else {
      notifications.length = 0
      window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT))
    }
  }
}

export function NotificationContainer () {
  const [nots, setNots] = useState([...notifications])

  useEffect(() => {
    const handler = () => setNots([...notifications])
    window.addEventListener(NOTIFICATION_EVENT, handler)
    return () => window.removeEventListener(NOTIFICATION_EVENT, handler)
  }, [])

  return (
    <div className='notification-container'>
      {nots.map(notif => (
        <NotificationItem
          key={notif.key}
          message={notif.message || notif.type}
          descriptions={notif.descriptions}
          type={notif.type}
          duration={notif.duration}
          count={notif.count || 1}
          onClose={() => removeNotification(notif.key)}
        />
      ))}
    </div>
  )
}

function NotificationItem ({ message, descriptions = [], type, onClose, duration = 18.5, count = 1 }: NotificationItemProps) {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (duration > 0) {
      timeoutRef.current = setTimeout(onClose, duration * 1000)
    }
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [count])

  const handleMouseEnter = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  const handleMouseLeave = () => {
    if (duration > 0 && !timeoutRef.current) {
      timeoutRef.current = setTimeout(onClose, duration * 1000)
    }
  }

  const handleCopy = (text: ReactNode, e: MouseEvent) => {
    e.stopPropagation()
    const textToCopy = getTextFromReactChildren(text)
    copy(textToCopy)
  }

  const className = classnames('notification', type)
  const titleText = getTextFromReactChildren(message)
  const title = count > 1 ? `(${count}) ${titleText}` : message
  const validDescriptions = descriptions.filter(Boolean)

  return (
    <div
      className={className}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className='notification-content'>
        <div className='notification-message'>
          <div className='notification-icon'>{messageIcons[type]}</div>
          <div className='notification-title' title={titleText}>{title}</div>
          <CopyOutlined
            className='notification-copy-icon'
            onClick={(e) => handleCopy(message, e)}
          />
        </div>
        {validDescriptions.length > 0 && (
          <div className='notification-description'>
            {validDescriptions.map((desc, i) => (
              <div key={i}>{desc}</div>
            ))}
            <CopyOutlined
              className='notification-copy-icon'
              onClick={(e) => handleCopy(validDescriptions, e)}
            />
          </div>
        )}
      </div>
      <CloseOutlined className='notification-close' onClick={onClose} />
    </div>
  )
}
