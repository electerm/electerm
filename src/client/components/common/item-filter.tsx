/**
 * Reusable filter control: a filter icon button that opens a checkbox list.
 * Shared by the terminal info panel and the remote monitor bar.
 */
import { Popover, type PopoverProps } from 'antd'
import { CheckOutlined, FilterOutlined } from '@ant-design/icons'
import './item-filter.styl'

const e = window.translate

interface Props {
  ids?: readonly string[]
  labels?: Partial<Record<string, string>>
  selected?: readonly string[] | ReadonlySet<string>
  onToggle: (id: string) => void
  onOpenChange?: PopoverProps['onOpenChange']
  placement?: PopoverProps['placement']
  className?: string
}

export default function ItemFilter (props: Props) {
  const {
    ids = [],
    // built-in items are labelled from the locale; anything without a key (a
    // bookmark watcher, say) passes its own name in here
    labels = {},
    selected,
    onToggle,
    onOpenChange,
    placement = 'bottomRight',
    className = ''
  } = props
  const chosen = selected instanceof Set
    ? selected
    : new Set(selected || [])
  const title = e('filter')
  const total = ids.length
  const count = ids.filter(id => chosen.has(id)).length
  const content = (
    <div className='item-filter-list' role='menu'>
      {
        ids.map(id => {
          const active = chosen.has(id)
          const label = labels[id] || e(id)
          return (
            <div
              aria-checked={active}
              className={'item-filter-item' + (active ? ' item-filter-item-on' : '')}
              data-filter-item={id}
              key={id}
              onClick={() => onToggle(id)}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onToggle(id)
                }
              }}
              role='menuitemcheckbox'
              tabIndex={0}
              title={label}
            >
              <span className='item-filter-check'>
                {active ? <CheckOutlined /> : null}
              </span>
              <span className='item-filter-label'>{label}</span>
            </div>
          )
        })
      }
    </div>
  )
  return (
    <Popover
      content={content}
      onOpenChange={onOpenChange}
      placement={placement}
      title={title}
      trigger='click'
    >
      <button
        aria-label={`${title} (${count}/${total})`}
        className={'item-filter' + (className ? ` ${className}` : '')}
        title={title}
        type='button'
      >
        <FilterOutlined />
        <span className='item-filter-count'>({count}/{total})</span>
      </button>
    </Popover>
  )
}
