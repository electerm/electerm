import { useLayoutEffect, useRef } from 'react'
import { Input } from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import HelpIcon, { HelpLink } from '../common/help-icon'
import './settings-page.styl'

const notificationGuide = 'https://github.com/electerm/electerm/wiki/Terminal-bell-and-notifications'
const agentSection = { en: 'agent-notifications', zh: 'agent-通知' }
const notificationSections = {
  terminalBell: { en: 'terminal-bell', zh: '终端响铃' },
  unseenTabOutput: { en: 'unseen-output-in-tabs', zh: '标签页未读输出提示' },
  agentCompletionNotification: agentSection,
  agentNotificationSound: agentSection
}

function notificationHelp (name) {
  const section = notificationSections[name]
  if (!section) return
  const language = window.store._config.language || window.initLanguage || 'en_us'
  return notificationGuide + '#' + (language.startsWith('zh') ? section.zh : section.en)
}

export function SettingsLabel ({ name, label, htmlFor = name, help }) {
  const link = notificationHelp(name)
  return (
    <div className='preferences-label'>
      <label htmlFor={htmlFor}>{label}</label>
      {link && <HelpLink link={link} label={label} />}
      {help && <HelpIcon link={help} />}
    </div>
  )
}

export function SettingsHeader ({ title, action, query, onSearch, searchLabel, headerRef, children }) {
  const localRef = useRef(null)
  const ref = headerRef || localRef
  useLayoutEffect(() => {
    const scroller = ref.current?.closest('.setting-col-content')
    if (scroller) scroller.scrollTop = 0
  }, [query, title, ref])

  return (
    <header ref={ref} className='preferences-header'>
      <div className='preferences-heading'>
        <h2>{title}</h2>
        {action}
      </div>
      {onSearch && (
        <div className='preferences-tools'>
          <Input
            allowClear prefix={<SearchOutlined />} aria-label={searchLabel}
            placeholder={searchLabel} value={query} onChange={event => onSearch(event.target.value)}
          />
          {children}
        </div>
      )}
    </header>
  )
}

export function SettingsSection ({ title, id, children }) {
  return (
    <section id={id} className='preferences-section'>
      {title && <h3>{title}</h3>}
      <div className='preferences-card'>{children}</div>
    </section>
  )
}
