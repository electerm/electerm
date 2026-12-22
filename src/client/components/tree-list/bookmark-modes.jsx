import { MenuFoldOutlined, MenuUnfoldOutlined, UnorderedListOutlined, AlignLeftOutlined } from '@ant-design/icons'
import { updateBookmarkView } from '../../common/bookmark-view'

export function bmLabel (cn, en) {
  return /^zh/i.test(window.store.config.language || window.initLanguage) ? cn : en
}

const symbols = {
  bookmark: 'M18.5 21 12 17l-6.5 4V5A2 2 0 0 1 7.5 3h9a2 2 0 0 1 2 2ZM12 7v6m-3-3h6',
  group: 'M2.5 6a2 2 0 0 1 2-2H10l2.5 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2ZM12 10.5v6m-3-3h6'
}

function ToolIcon ({ name }) {
  return (
    <svg width='17' height='17' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
      <path d={symbols[name]} />
    </svg>
  )
}

export function BookmarkModes ({ connect, doubleClick, onSwitch, onNew, onGroup, children }) {
  const connectTip = doubleClick ? bmLabel('单击选中，双击连接', 'Select once, double-click to connect') : bmLabel('单击书签连接服务器', 'Click a bookmark to connect')
  const manageTip = bmLabel('单击书签编辑，分组旁可添加子分组', 'Click to edit or add a subgroup')
  return (
    <>
      <div className='bm-modes' role='group' aria-label={bmLabel('书签模式', 'Bookmark mode')}>
        <button type='button' aria-pressed={connect} title={connectTip} className='bm-connect' onClick={connect ? undefined : onSwitch}>
          {bmLabel('连接服务器', 'Connect')}
        </button>
        <button type='button' aria-pressed={!connect} title={manageTip} className='bm-manage' onClick={connect ? onSwitch : undefined}>
          {bmLabel('管理书签', 'Manage')}
        </button>
      </div>
      <div className='bm-tools'>
        <button type='button' className='bm-add' onClick={onNew}>
          <ToolIcon name='bookmark' />{window.translate('newBookmark')}
        </button>
        <button type='button' className='bm-group' onClick={onGroup}>
          <ToolIcon name='group' />{bmLabel('新建分组', 'New group')}
        </button>
        {children}
      </div>
    </>
  )
}

export function BookmarkFilters ({ filter, onFilter, compact, expanded, locked, history }) {
  const fold = expanded ? bmLabel('折叠', 'Collapse') : bmLabel('展开', 'Expand')
  const density = compact ? bmLabel('详细', 'Details') : bmLabel('紧凑', 'Compact')
  return (
    <div className='bm-filters'>
      {[
        ['all', bmLabel('全部', 'All')],
        ['favorites', bmLabel('收藏', 'Starred')],
        ...(history ? [['recent', bmLabel('最近', 'Recent')]] : [])
      ].map(([key, label]) => <button key={key} data-filter={key} aria-pressed={filter === key} onClick={() => onFilter(key)}>{label}</button>)}
      <button className='bm-fold' title={fold} disabled={locked} onClick={expanded ? window.store.collapseBookmarks : window.store.expandBookmarks}>
        {expanded ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}<span>{fold}</span>
      </button>
      <button className='bm-density' title={density} onClick={() => updateBookmarkView({ compact: !compact })}>
        {compact ? <AlignLeftOutlined /> : <UnorderedListOutlined />}<span>{density}</span>
      </button>
    </div>
  )
}
