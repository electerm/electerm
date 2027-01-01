import { useEffect, useState, type ReactNode } from 'react'
import {
  CheckCircleFilled, CheckCircleOutlined, CloseOutlined, HeartOutlined, MoonOutlined,
  StarFilled, StarOutlined, SunOutlined
} from '@ant-design/icons'
import { Button, Space, Tooltip } from 'antd'
import Link from '../common/external-link'
import ListItemActions from '../common/list-item-actions'
import classnames from 'classnames'
import highlight from '../common/highlight'
import { defaultThemeId } from '../../common/theme-defaults'
import { themeUrl } from '../../common/online-themes'
import isColorDark from '../../common/is-color-dark'
import type { DataId } from '../../common/bookmark-types'
import type { ThemeItem } from '../../types/theme-panel'

const e = window.translate

export function themeName (item: ThemeItem) {
  return item.id === defaultThemeId ? e(item.id) : item.name ?? String(item.id)
}

function ThemeSwatches ({ item }: { item: ThemeItem }) {
  const { main, text, primary } = item.uiThemeConfig ?? {}
  const { red, green, yellow, blue, magenta, cyan } = item.themeConfig ?? {}
  return (
    <span className='theme-swatches' style={{ backgroundColor: main, color: text }} aria-hidden='true'>
      {isColorDark(main) ? <MoonOutlined /> : <SunOutlined />}
      Aa
      {[primary, red, green, yellow, blue, magenta, cyan].map((color, i) => (
        <span className='theme-swatch' key={i} style={{ backgroundColor: color }} />
      ))}
    </span>
  )
}

interface PreviewProps<T extends ThemeItem> {
  item: T
  onApply: (item: T) => void
}

function ThemePreview<T extends ThemeItem> ({ item, onApply }: PreviewProps<T>) {
  const { store } = window
  const { id } = item
  const [open, setOpen] = useState(false)

  // Only the row that owns the preview may roll it back. A filter, page
  // change or tab switch can unmount multiple rows at once.
  useEffect(() => {
    return () => {
      if (store.themePreview?.id === id) store.themePreview = null
    }
  }, [store, id])

  function toggle (visible: boolean) {
    setOpen(visible)
    if (visible) {
      store.themePreview = item
    } else if (store.themePreview?.id === id) {
      store.themePreview = null
    }
  }

  function apply () {
    onApply(item)
    toggle(false)
  }

  const controls = (
    <Space.Compact>
      <Button size='small' icon={<CloseOutlined />} onClick={() => toggle(false)}>
        {e('cancel')}
      </Button>
      <Button size='small' icon={<CheckCircleOutlined />} onClick={apply} type='primary'>
        {e('apply')}
      </Button>
    </Space.Compact>
  )
  return (
    <Tooltip title={controls} trigger='click' open={open} onOpenChange={toggle} placement='top'>
      <button type='button' className='theme-preview' aria-label={e('preview')} aria-pressed={open}>
        <CheckCircleOutlined />
      </button>
    </Tooltip>
  )
}

interface Props<T extends ThemeItem> extends PreviewProps<T> {
  activeItemId?: DataId
  applied: boolean
  keyword: string
  onClickItem: (item: T) => void
  renderDelBtn?: (item: T) => ReactNode
  favorite?: boolean
}

export default function ThemeListItem<T extends ThemeItem> ({
  item, activeItemId, applied, keyword, onClickItem, onApply, renderDelBtn, favorite
}: Props<T>) {
  const title = themeName(item)
  const online = item.type === 'online'
  const linkLabel = `${e('open')} · ${title} · theme.electerm.org`
  const cls = classnames('item-list-unit theme-item', {
    active: activeItemId === item.id,
    current: applied,
    'online-theme': online
  })
  return (
    <div className={cls} aria-current={applied || undefined}>
      <button type='button' className='list-item-title pd1y pd2x' onClick={() => onClickItem(item)}>
        <span className='elli' title={title}>
          {applied && <CheckCircleFilled className='mg1r' aria-hidden='true' />}
          {highlight(title, keyword)}
        </span>
        <ThemeSwatches item={item} />
      </button>
      {online && <span className='mg2r'><HeartOutlined /> {item.likeCount}</span>}
      <ListItemActions>
        {item.type !== 'iterm' && renderDelBtn?.(item)}
        {!online && (
          <button
            type='button'
            className='theme-favorite'
            title={e('favorites')}
            aria-label={e('favorites') + ' · ' + title}
            aria-pressed={favorite}
            onClick={() => window.store.toggleThemeFavorite(item.id)}
          >
            {favorite ? <StarFilled /> : <StarOutlined />}
          </button>
        )}
        <ThemePreview item={item} onApply={onApply} />
      </ListItemActions>
      {online && (
        <Link
          className='theme-link'
          to={themeUrl(item.onlineId)}
          title={linkLabel}
          aria-label={linkLabel}
        />
      )}
    </div>
  )
}
