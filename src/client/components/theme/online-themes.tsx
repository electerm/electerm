import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Spin } from 'antd'
import { applyOnlineTheme, loadOnlineThemes, matchesOnlineTheme, type OnlineTheme } from '../../common/online-themes'
import type { StoredTheme } from '../../common/terminal-theme'
import type { DataId } from '../../common/bookmark-types'
import type { ClientStore } from '../../types/platform'
import Search from '../common/search'
import ThemeListItem from './theme-list-item'

const e = window.translate

interface Props {
  store: ClientStore
  activeItemId?: DataId
  onClickItem: (item: OnlineTheme) => void
  current?: StoredTheme
}

export default function OnlineThemes ({ store, activeItemId, onClickItem, current }: Props) {
  const [themes, setThemes] = useState<OnlineTheme[] | null>(null)
  const [keyword, setKeyword] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = setTimeout(() => controller.abort(), 15000)
    loadOnlineThemes(controller.signal)
      .then(items => {
        if (!active) return
        setThemes(items)
        // Refresh only the still-selected online snapshot. Selecting a row
        // through onClickItem would also open the editor on narrow screens.
        const selected = store.settingItem
        if ('type' in selected && selected.type === 'online') {
          const updated = items.find(item => item.id === selected.id)
          if (updated) store.setSettingItem(updated)
        }
      })
      .catch(() => { if (active) setFailed(true) })
      .finally(() => clearTimeout(timer))
    return () => {
      active = false
      controller.abort()
    }
  }, [attempt, store])

  function retry () {
    setFailed(false)
    setAttempt(attempt + 1)
  }

  if (failed) {
    return (
      <Alert
        type='error'
        showIcon
        title={e('error') + ' · theme.electerm.org'}
        action={<Button type='link' size='small' onClick={retry}>{e('retry')}</Button>}
      />
    )
  }
  if (!themes) return <div className='pd3 aligncenter'><Spin /></div>
  const query = keyword.trim().toLowerCase()
  const results = themes.filter(item => item.name.toLowerCase().includes(query))
  return (
    <>
      <div className='pd1y'>
        <Search allowClear placeholder={e('search')} value={keyword} onChange={ev => setKeyword(ev.target.value)} />
      </div>
      <div className='item-list-wrap'>
        {results.map(item => (
          <ThemeListItem
            key={item.id}
            item={item}
            activeItemId={activeItemId}
            applied={matchesOnlineTheme(current, item)}
            keyword={query}
            onClickItem={onClickItem}
            onApply={item => applyOnlineTheme(store, item)}
          />
        ))}
        {!results.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
      </div>
    </>
  )
}
