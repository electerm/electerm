import { Button, Popover } from 'antd'
import { FilterOutlined } from '@ant-design/icons'
import isColorDark from '../../common/is-color-dark'

const e = window.translate
const groups = [
  ['networking', 'linux', 'development'],
  ['dark', 'light'],
  ['high-contrast', 'warm', 'cool', 'neutral', 'pastel', 'retro', 'neon']
]

const labels = {
  list: ['List', '列表', '列表'],
  filter: ['Filter', '筛选', '篩選'],
  favorites: ['Favorites', '收藏', '收藏'],
  networking: ['Networking', '网络设备', '網路設備'],
  linux: ['Linux', 'Linux', 'Linux'],
  development: ['Development', '开发', '開發'],
  dark: ['Dark', '深色', '深色'],
  light: ['Light', '浅色', '淺色'],
  'high-contrast': ['High contrast', '高对比度', '高對比度'],
  warm: ['Warm', '暖色', '暖色'],
  cool: ['Cool', '冷色', '冷色'],
  neutral: ['Neutral', '中性', '中性'],
  pastel: ['Pastel', '柔和', '柔和'],
  retro: ['Retro', '复古', '復古'],
  neon: ['Neon', '霓虹', '霓虹']
}

export function themeLabel (key, language) {
  const index = language === 'zh_cn' ? 1 : language === 'zh_tw' ? 2 : 0
  return window.getLang(language)?.[key] || labels[key][index]
}

export function matchesTheme (item, filters) {
  return filters.every(filter => {
    if (item.tags?.length) return item.tags.includes(filter)
    // Match the sun/moon indicator for default and user-created themes.
    return filter === (isColorDark(item.uiThemeConfig.main) ? 'dark' : 'light')
  })
}

export default function ThemeFilter ({ filters, onChange, language }) {
  const label = key => themeLabel(key, language)
  function toggle (id, group) {
    const next = filters.includes(id)
      ? filters.filter(key => key !== id)
      : [...filters.filter(key => !group.includes(key)), id]
    onChange(next)
  }

  const content = (
    <div className='theme-filter-options'>
      <div className='theme-filter-header'>
        <strong>{label('filter')}</strong>
        <Button size='small' type='link' disabled={!filters.length} onClick={() => onChange([])}>
          {e('reset')}
        </Button>
      </div>
      {groups.map(group => (
        <div key={group[0]} className='theme-filter-group'>
          {group.map(id => (
            <Button
              key={id}
              data-theme-tag={id}
              aria-pressed={filters.includes(id)}
              type={filters.includes(id) ? 'primary' : 'default'}
              size='small'
              onClick={() => toggle(id, group)}
            >
              {label(id)}
            </Button>
          ))}
        </div>
      ))}
    </div>
  )
  const title = [label('filter'), ...filters.map(label)].join(' · ')
  return (
    <Popover placement='bottomLeft' trigger='click' content={content}>
      <button type='button' className='theme-filter' title={title} aria-label={title}>
        <FilterOutlined />
        {filters.length > 0 && <span>{filters.length}</span>}
      </button>
    </Popover>
  )
}
