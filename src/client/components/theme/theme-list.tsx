import List from '../setting-panel/list'
import type { MouseEvent } from 'react'
import type { Identified } from '../../common/bookmark-types'
import { CloudOutlined, LoadingOutlined, CheckCircleFilled, PlusOutlined, StarFilled, UnorderedListOutlined } from '@ant-design/icons'
import { Button, Empty, Pagination, Tabs } from 'antd'
import Search from '../common/search'
import ThemeListItem, { themeName } from './theme-list-item'
import OnlineThemes from './online-themes'
import ThemeFilter, { matchesTheme } from './theme-filter'
import { buildNewTheme } from '../../common/terminal-theme'
import './terminal-theme-list.styl'

const e = window.translate

export default class ThemeList extends List<'terminalThemes'> {
  del = (item: Identified, event?: MouseEvent) => {
    event?.stopPropagation()
    this.props.store.delTheme(item)
  }

  handlePager = (page: number, pageSize: number) => {
    this.setState({ page, pageSize })
  }

  render () {
    const { ready, page, pageSize, filters = [], keyword, tab = 'list' } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const {
      list = [], type, listStyle, onClickItem, active, activeItemId, favoriteIds, store
    } = this.props
    const favorites = new Set(favoriteIds)
    const saved = list.filter(item => favorites.has(item.id))
    const favoriteLabel = e('favorites')
    const query = keyword.trim().toLowerCase()
    const results = (tab === 'favorites' ? saved : list).filter(item =>
      themeName(item).toLowerCase().includes(query) && matchesTheme(item, filters)
    )
    const current = Math.min(page, Math.max(1, Math.ceil(results.length / pageSize)))
    const visible = results.slice((current - 1) * pageSize, current * pageSize)
    const content = (
      <>
        <div className='pd1y'>
          <Search
            prefix={
              <ThemeFilter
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
        <div className='item-list-wrap' style={listStyle}>
          {visible.map(item => (
            <ThemeListItem
              key={item.id}
              item={item}
              activeItemId={activeItemId}
              applied={active?.id === item.id}
              keyword={query}
              onClickItem={onClickItem}
              onApply={item => store.setTheme(item.id)}
              renderDelBtn={this.renderDelBtn}
              favorite={favorites.has(item.id)}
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
      <>
        <div className='theme-toolbar'>
          {active && (
            <button
              className='theme-current'
              type='button'
              aria-label={e('selected') + ' · ' + themeName(active)}
              aria-current='true'
              title={themeName(active)}
              onClick={() => onClickItem(active)}
            >
              <CheckCircleFilled aria-hidden='true' />
              <strong className='elli'>{themeName(active)}</strong>
            </button>
          )}
          <Button
            className='theme-create'
            title={e('newTheme')}
            aria-label={e('newTheme')}
            icon={<PlusOutlined />}
            onClick={() => onClickItem(buildNewTheme())}
          >
            <span className='theme-create-label'>{e('newTheme')}</span>
          </Button>
        </div>
        <Tabs
          className={`item-list item-type-${type} theme-tabs`}
          size='small'
          tabBarGutter={12}
          destroyOnHidden
          activeKey={tab}
          onChange={tab => this.setState({ tab, page: 1 })}
          items={[
            {
              key: 'list',
              label: e('list'),
              icon: <UnorderedListOutlined />,
              children: content
            },
            {
              key: 'favorites',
              label: `${favoriteLabel} (${saved.length})`,
              icon: <StarFilled />,
              children: content
            },
            {
              key: 'online',
              label: e('online'),
              icon: <CloudOutlined />,
              children: (
                <OnlineThemes
                  store={store}
                  activeItemId={activeItemId}
                  onClickItem={onClickItem}
                  current={active}
                />
              )
            }
          ]}
        />
      </>
    )
  }
}
