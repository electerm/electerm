/**
 * Bookmark from history modal - used to create bookmark from history item
 */

import { upgradeSshBookmark } from '../../common/ssh-auth-fields.ts'
import React, { lazy } from 'react'
import { PanelSuspense } from '../common/lazy-boundary'
import { Button } from 'antd'
import message from '../common/message'
import { PlusOutlined } from '@ant-design/icons'
import Modal from '../common/modal'
import { refsStatic } from '../common/ref'
import { defaultBookmarkGroupId } from '../../common/constants'
import type { DataId } from '../../common/bookmark-types'
import type { Bookmark, HistoryEntry, StoredBookmarkGroup } from '../../store/init-state'
import generate from '../../common/uid'
import copy from 'json-deep-copy'

// the AI category picker is the heaviest thing in this modal (antd Table +
// Select + the AI category formatters). The modal itself must stay mounted to
// serve its imperative `show()`, but its children never render while closed,
// so deferring here keeps that whole subtree out of the startup bundle.
const AICategorySelect = lazy(() => import('./common/ai-category-select'))

const e = window.translate

type HistoryTab = NonNullable<HistoryEntry['tab']>

interface State {
  visible: boolean
  tab: HistoryTab | null
  selectedCategory: DataId
}

export default class BookmarkFromHistoryModal extends React.PureComponent<object, State> {
  state: State = {
    visible: false,
    tab: null,
    selectedCategory: defaultBookmarkGroupId
  }

  componentDidMount () {
    refsStatic.add('bookmark-from-history-modal', this)
  }

  show (tab: HistoryTab) {
    const snapshot: HistoryTab = copy(tab)
    this.setState({
      visible: true,
      tab: upgradeSshBookmark(snapshot),
      selectedCategory: defaultBookmarkGroupId
    })
  }

  handleClose = () => {
    this.setState({
      visible: false,
      tab: null,
      selectedCategory: defaultBookmarkGroupId
    })
  }

  buildBookmark = () => {
    const { tab } = this.state
    if (!tab) return null

    const r: Bookmark = {
      ...tab,
      id: generate()
    }
    delete r.parentId
    delete r.category
    return r
  }

  handleConfirm = () => {
    const { selectedCategory } = this.state
    const bookmark = this.buildBookmark()
    if (!bookmark) {
      return
    }

    const { store } = window
    // A peer can replace every folder while the dialog is open.
    const findGroup = (id: DataId) => store.bookmarkGroups.find((g): g is StoredBookmarkGroup =>
      typeof g !== 'string' && g.id === id)
    const existing = findGroup(selectedCategory) || findGroup(defaultBookmarkGroupId)
    const group = existing || store.createDefaultBookmarkGroup()
    bookmark.color = group.color
    store.addItem(bookmark, 'bookmarks')
    group.bookmarkIds = [...(group.bookmarkIds || []), bookmark.id]
    if (!existing) store.addBookmarkGroup(group)
    message.success(e('Done'))
    this.handleClose()
  }

  render () {
    const { visible, selectedCategory } = this.state

    if (!visible) {
      return null
    }

    const bookmark = this.buildBookmark()
    const bookmarkJson = JSON.stringify(bookmark, null, 2)
    const { bookmarkGroups } = window.store
    const categories = bookmarkGroups.some(g => typeof g !== 'string' && g.id === defaultBookmarkGroupId)
      ? bookmarkGroups
      : [window.store.createDefaultBookmarkGroup(), ...bookmarkGroups]

    const modalProps = {
      open: visible,
      // Terminal startup and window activation can both request focus while
      // the category picker is open. Keep the background terminal inert.
      nativeDialog: true,
      title: (
        <span>
          <PlusOutlined className='mg1r' />
          {e('bookmarks')}
        </span>
      ),
      width: 600,
      onCancel: this.handleClose,
      footer: (
        <div className='custom-modal-footer-buttons'>
          <Button onClick={this.handleClose}>
            {e('cancel')}
          </Button>
          <Button type='primary' onClick={this.handleConfirm}>
            {e('confirm')}
          </Button>
        </div>
      )
    }

    return (
      <Modal {...modalProps}>
        <div className='bookmark-from-history-modal pd2'>
          <div className='pd1b'>
            <PanelSuspense>
              <AICategorySelect
                bookmarkGroups={categories}
                value={selectedCategory}
                onChange={(val) => this.setState({ selectedCategory: val })}
              />
            </PanelSuspense>
          </div>
          <div className='pd1b'>
            <pre className='bookmark-json-preview'>
              {bookmarkJson}
            </pre>
          </div>
        </div>
      </Modal>
    )
  }
}
