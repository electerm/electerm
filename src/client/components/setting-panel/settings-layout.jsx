import { useLayoutEffect, useRef } from 'react'
import { Input } from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import HelpIcon from '../common/help-icon'
import './settings-page.styl'

export function SettingsLabel ({ htmlFor, label, help }) {
  return (
    <div className='preferences-label'>
      <label htmlFor={htmlFor}>{label}</label>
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
