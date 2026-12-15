import List from '../setting-panel/list'
import { LoadingOutlined, CheckCircleOutlined, StarFilled, UnorderedListOutlined } from '@ant-design/icons'
import { Empty, Pagination, Tabs } from 'antd'
import Search from '../common/search'
import ThemeListItem from './theme-list-item'
import ThemeFilter, { matchesTheme, themeLabel } from './theme-filter'
import { settingMap } from '../../common/constants'
import { defaultThemeId } from '../../common/theme-defaults'
import getInitItem from '../../common/init-setting-item'
import './terminal-theme-list.styl'

const e = window.translate

function themeName (item) {
  return item.id === defaultThemeId ? e(item.id) : item.name
}

export default class ThemeList extends List {
  state = { ...this.state, filters: [], tab: 'list' }

  del = (item, event) => {
    event.stopPropagation()
    this.props.store.delTheme(item)
  }

  handlePager = (page, pageSize) => {
    this.setState({ page, pageSize })
  }

  renderCurrentTheme () {
    const { theme, list } = this.props
    const item = list.find(d => d.id === theme)
    if (!item) {
      return null
    }
    return (
      <div className='pd2'>
        <CheckCircleOutlined className='mg1r' />
        {themeName(item)}
      </div>
    )
  }

  render () {
    const { ready, page, pageSize, filters, keyword, tab } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const {
      list = [], type, listStyle, onClickItem, theme, activeItemId, favoriteIds, language
    } = this.props
    const favorites = new Set(favoriteIds)
    const saved = list.filter(item => favorites.has(item.id))
    const favoriteLabel = themeLabel('favorites', language)
    const query = keyword.trim().toLowerCase()
    const results = (tab === 'favorites' ? saved : list).filter(item =>
      themeName(item).toLowerCase().includes(query) && matchesTheme(item, filters)
    )
    const current = Math.min(page, Math.max(1, Math.ceil(results.length / pageSize)))
    const visible = results.slice((current - 1) * pageSize, current * pageSize)
    if (tab === 'list') visible.unshift(getInitItem([], settingMap.terminalThemes))
    const content = (
      <>
        <div className='pd1y'>
          <Search
            prefix={
              <ThemeFilter
                language={language}
                filters={filters}
                onChange={filters => this.setState({ filters, page: 1 })}
              />
            }
            allowClear
            placeholder={e('search')}
            onChange={this.handleChange}
            value={keyword}
          />
        </div>
        {tab === 'list' && this.renderCurrentTheme()}
        <div className='item-list-wrap' style={listStyle}>
          {visible.map(item => (
            <ThemeListItem
              key={item.id || 'new-theme'}
              item={item}
              activeItemId={activeItemId}
              theme={theme}
              keyword={query}
              onClickItem={onClickItem}
              renderDelBtn={this.renderDelBtn}
              favorite={favorites.has(item.id)}
              favoriteLabel={favoriteLabel}
            />
          ))}
          {!results.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
        </div>
        <Pagination
          onChange={this.handlePager}
          total={results.length}
          current={current}
          pageSize={pageSize}
          hideOnSinglePage
          simple
        />
      </>
    )
    return (
      <Tabs
        className={`item-list item-type-${type} theme-tabs`}
        size='small'
        destroyOnHidden
        activeKey={tab}
        onChange={tab => this.setState({ tab, page: 1 })}
        items={[
          {
            key: 'list',
            label: themeLabel('list', language),
            icon: <UnorderedListOutlined />,
            children: content
          },
          {
            key: 'favorites',
            label: `${favoriteLabel} (${saved.length})`,
            icon: <StarFilled />,
            children: content
          }
        ]}
      />
    )
  }
}
