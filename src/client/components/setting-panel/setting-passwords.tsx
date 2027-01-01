import type { Bookmark, BookmarkId } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'
import { useEffect, useState } from 'react'
import { auto } from '@electerm/manate/react'
import { CopyOutlined, EditOutlined, KeyOutlined } from '@ant-design/icons'
import { Button, Empty, Input, Modal, Pagination, Space, Tooltip } from 'antd'
import message from '../common/message'
import createTitle from '../../common/create-title'
import { copy as copyToClipboard } from '../../common/clipboard'
import { settingMap } from '../../common/constants'
import { SettingsHeader, SettingsSection } from './settings-layout'
import { useSettingsLocale } from './settings-antd-locale'

const e = window.translate

interface Entry {
  id: BookmarkId
  title: string
}

interface EditingGroup {
  password: string
  entries: Entry[]
  ids: Set<BookmarkId>
}

type Props = Pick<ClientStore, 'bookmarks' | 'editItem'>

function groupBookmarks (bookmarks: readonly Bookmark[]) {
  const groups = new Map<string, Entry[]>()
  for (const bookmark of bookmarks) {
    if (!bookmark.password) continue
    let entries = groups.get(bookmark.password)
    if (!entries) {
      entries = []
      groups.set(bookmark.password, entries)
    }
    entries.push({ id: bookmark.id, title: createTitle(bookmark) })
  }
  return groups
}

function sameMembers (entries: readonly Pick<Entry, 'id'>[] | undefined, ids: ReadonlySet<BookmarkId>) {
  if (entries?.length !== ids.size) return false
  const remaining = new Set(ids)
  return entries.every(({ id }) => remaining.delete(id))
}

function warnGroupChanged () {
  message.warning(e('bookmarks') + ' · ' + e('updated'))
}

export default auto(function SettingPasswords ({ bookmarks, editItem }: Props) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [editing, setEditing] = useState<EditingGroup | null>(null)
  const [draft, setDraft] = useState('')
  const locale = useSettingsLocale(window.store.config.language || window.initLanguage)
  const groups = groupBookmarks(bookmarks)
  const keyword = query.trim().toLowerCase()
  const results = []
  for (const [password, entries] of groups) {
    const matches = entries.filter(entry => entry.title.toLowerCase().includes(keyword))
    if (matches.length) results.push({ password, entries, matches })
  }
  results.sort((a, b) => b.entries.length - a.entries.length)
  const current = Math.min(page, Math.max(1, Math.ceil(results.length / pageSize)))
  const visible = results.slice((current - 1) * pageSize, current * pageSize)
  const groupUnchanged = editing && sameMembers(groups.get(editing.password), editing.ids)
  const editLabel = e('edit') + ' · ' + e('password')

  useEffect(() => {
    if (editing && !groupUnchanged) {
      setEditing(null)
      setDraft('')
      warnGroupChanged()
    }
  }, [editing, groupUnchanged])

  function closeEditor () {
    setEditing(null)
    setDraft('')
  }

  function save () {
    if (!editing || !draft || draft === editing.password) return
    // A sync can replace the bookmarks before React renders the new group.
    const currentMembers = window.store.bookmarks.filter(({ password }) => password === editing.password)
    if (!sameMembers(currentMembers, editing.ids)) {
      closeEditor()
      return warnGroupChanged()
    }
    for (const { id } of editing.entries) editItem(id, { password: draft }, settingMap.bookmarks)
    closeEditor()
  }

  return (
    <div className='preferences'>
      <SettingsHeader
        title={e('password')} searchLabel={e('search') + ' · ' + e('bookmarks')}
        query={query} onSearch={value => {
          setQuery(value)
          setPage(1)
        }}
      />
      {visible.length
        ? (
          <SettingsSection title={e('bookmarks')}>
            {visible.map(({ password, entries, matches }) => (
              <div className='preferences-row' key={entries[0].id}>
                <div className='preferences-label'>
                  <Tooltip title={entries.map(entry => entry.title).join(', ')}>
                    <div>{matches.slice(0, 2).map(entry => <div key={entry.id}>{entry.title}</div>)}</div>
                  </Tooltip>
                  <div className='password-summary'>
                    <KeyOutlined /> <span>••••••••</span>
                    <span>{e('bookmarks')} · {entries.length}</span>
                  </div>
                </div>
                <Space size={4}>
                  <Tooltip title={e('copy')}>
                    <Button type='text' icon={<CopyOutlined />} aria-label={e('copy')} onClick={() => copyToClipboard(password)} />
                  </Tooltip>
                  <Tooltip title={editLabel}>
                    <Button
                      type='text' icon={<EditOutlined />} aria-label={editLabel}
                      onClick={() => {
                        setEditing({ password, entries, ids: new Set(entries.map(({ id }) => id)) })
                        setDraft(password)
                      }}
                    />
                  </Tooltip>
                </Space>
              </div>
            ))}
          </SettingsSection>
          )
        : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={e('notFoundContent')} />}
      {results.length > 10 && (
        <Pagination
          size='small' total={results.length} current={current} pageSize={pageSize} locale={locale.Pagination}
          showSizeChanger onChange={(next, size) => {
            setPage(next)
            setPageSize(size)
          }}
        />
      )}
      <Modal
        title={editLabel} open={!!groupUnchanged} onCancel={closeEditor} onOk={save}
        okText={e('save')} cancelText={e('cancel')} okButtonProps={{ disabled: !draft || draft === editing?.password }}
      >
        <Input.Password aria-label={e('password')} value={draft} onChange={event => setDraft(event.target.value)} />
        <h3 className='pd2t'>{e('bookmarks')}</h3>
        <ul>{editing?.entries.map(({ id, title }) => <li key={id}>{title}</li>)}</ul>
      </Modal>
    </div>
  )
})
