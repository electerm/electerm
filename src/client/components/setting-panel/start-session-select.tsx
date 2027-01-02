import { TreeSelect, Tabs, Select, Empty } from 'antd'
import { useState, type ReactNode } from 'react'
import copy from 'json-deep-copy'
import { createTitleWithTag } from '../../common/create-title'
import {
  AppstoreOutlined,
  BookOutlined
} from '@ant-design/icons'
import HelpIcon from '../common/help-icon'
import { workspaceHelpLink } from '../../common/constants/links'
import buildMap from '../../common/build-map.ts'
import { mapBookmarkGroupTree } from '../../common/bookmark-group-tree.ts'
import type { BookmarkGroup, DataId } from '../../common/bookmark-types'
import type { ClientStore, StoreConfig } from '../../types/platform'

const e = window.translate
const { SHOW_CHILD } = TreeSelect

interface SelectionProps {
  onStartSessions: StoreConfig['onStartSessions']
  onChangeStartSessions: (value: StoreConfig['onStartSessions']) => void
}

type BookmarkProps = SelectionProps & Pick<ClientStore, 'bookmarks' | 'bookmarkGroups'>
type WorkspaceProps = SelectionProps & Pick<ClientStore, 'workspaces'>

interface SessionNode {
  key: DataId
  value: DataId
  title: ReactNode
  children?: SessionNode[]
}

function BookmarkSelect (props: BookmarkProps) {
  const {
    bookmarks,
    bookmarkGroups,
    onStartSessions,
    onChangeStartSessions
  } = props

  const buildData = () => {
    const bookmarkMap = buildMap(bookmarks)
    const groups = bookmarkGroups.filter(group => typeof group !== 'string')
    return mapBookmarkGroupTree<BookmarkGroup, SessionNode>(groups, {
      mapBookmark: id => {
        const x = bookmarkMap.get(id)
        if (!x) {
          return null
        }
        return {
          value: x.id,
          key: x.id,
          title: createTitleWithTag(x)
        }
      },
      mapGroup: (group, children) => {
        const node: SessionNode = {
          title: group.title,
          value: group.id,
          key: group.id
        }
        if (children.length) {
          node.children = children
        }
        return node
      }
    })
  }

  // onStartSessions is array for bookmarks
  const value = Array.isArray(onStartSessions) ? onStartSessions : []

  const rProps = {
    treeData: buildData(),
    value: copy(value),
    onChange: onChangeStartSessions,
    treeCheckable: true,
    showCheckedStrategy: SHOW_CHILD,
    placeholder: e('pleaseSelect'),
    style: {
      width: '100%'
    }
  }
  return (
    <TreeSelect<DataId[], SessionNode> {...rProps} />
  )
}

function WorkspaceSelect (props: WorkspaceProps) {
  const {
    workspaces,
    onStartSessions,
    onChangeStartSessions
  } = props

  if (!workspaces.length) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={e('notFoundContent')}
      />
    )
  }

  // onStartSessions is string for workspace
  const value = typeof onStartSessions === 'string' ? onStartSessions : undefined

  return (
    <Select<string | undefined>
      value={value}
      onChange={onChangeStartSessions}
      placeholder={e('workspaces')}
      style={{ width: '100%' }}
      allowClear
    >
      {workspaces.map(w => (
        <Select.Option key={w.id} value={w.id}>
          {w.name}
        </Select.Option>
      ))}
    </Select>
  )
}

export default function StartSessionSelect (props: BookmarkProps & WorkspaceProps) {
  const {
    onStartSessions,
    bookmarks,
    bookmarkGroups,
    workspaces,
    onChangeStartSessions
  } = props

  // Determine initial tab based on what's configured
  // string = workspace, array = bookmarks
  const getInitialTab = () => {
    if (typeof onStartSessions === 'string' && onStartSessions) {
      return 'workspaces'
    }
    return 'bookmarks'
  }

  const [activeTab, setActiveTab] = useState(getInitialTab)

  // When switching tabs, clear the value if needed
  const handleTabChange = (key: string) => {
    setActiveTab(key)
    // Reset to appropriate default when switching
    if (key === 'bookmarks' && typeof onStartSessions === 'string') {
      onChangeStartSessions([])
    } else if (key === 'workspaces' && Array.isArray(onStartSessions)) {
      onChangeStartSessions(undefined)
    }
  }

  const tabItems = [
    {
      key: 'bookmarks',
      label: (
        <span>
          <BookOutlined /> {e('bookmarks')}
        </span>
      )
    },
    {
      key: 'workspaces',
      label: (
        <span>
          <AppstoreOutlined /> {e('workspaces')}
          <HelpIcon link={workspaceHelpLink} />
        </span>
      )
    }
  ]

  return (
    <div>
      <Tabs
        items={tabItems}
        size='small'
        activeKey={activeTab}
        onChange={handleTabChange}
      />
      {activeTab === 'bookmarks'
        ? (
          <BookmarkSelect
            bookmarks={bookmarks}
            bookmarkGroups={bookmarkGroups}
            onStartSessions={onStartSessions}
            onChangeStartSessions={onChangeStartSessions}
          />
          )
        : (
          <WorkspaceSelect
            workspaces={workspaces}
            onStartSessions={onStartSessions}
            onChangeStartSessions={onChangeStartSessions}
          />
          )}
    </div>
  )
}
