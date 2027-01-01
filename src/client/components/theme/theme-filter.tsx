import { Button, Popover } from 'antd'
import { FilterOutlined } from '@ant-design/icons'
import isColorDark from '../../common/is-color-dark'
import type { ThemeItem } from '../../types/theme-panel'

const e = window.translate
const scenarioLabels: Record<string, string> = {
  networking: 'Networking',
  linux: 'Linux',
  development: 'Development'
}
const groups = [
  Object.keys(scenarioLabels),
  ['dark', 'light'],
  ['high-contrast', 'warm', 'cool', 'neutral', 'pastel', 'retro', 'neon']
]

function tagLabel (id: string) {
  return scenarioLabels[id] || e(id === 'high-contrast' ? 'highContrast' : id)
}

export function matchesTheme (item: ThemeItem, filters: readonly string[]) {
  return filters.every(filter => {
    if ('tags' in item && item.tags?.length) return item.tags.includes(filter)
    // Match the sun/moon indicator for default and user-created themes.
    return filter === (isColorDark(item.uiThemeConfig?.main) ? 'dark' : 'light')
  })
}

interface Props {
  filters: readonly string[]
  onChange: (filters: string[]) => void
}

export default function ThemeFilter ({ filters, onChange }: Props) {
  function toggle (id: string, group: readonly string[]) {
    const next = filters.includes(id)
      ? filters.filter(key => key !== id)
      : [...filters.filter(key => !group.includes(key)), id]
    onChange(next)
  }

  const content = (
    <div className='theme-filter-options'>
      <div className='theme-filter-header'>
        <strong>{e('filter')}</strong>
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
              {tagLabel(id)}
            </Button>
          ))}
        </div>
      ))}
    </div>
  )
  const title = [e('filter'), ...filters.map(tagLabel)].join(' · ')
  return (
    <Popover placement='bottomLeft' trigger='click' content={content}>
      <button type='button' className='theme-filter' title={title} aria-label={title}>
        <FilterOutlined />
        {filters.length > 0 && <span>{filters.length}</span>}
      </button>
    </Popover>
  )
}
