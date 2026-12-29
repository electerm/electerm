/**
 * Bookmark from history modal - used to create bookmark from history item
 */

import { upgradeSshBookmark } from '../../common/ssh-auth-fields.js'
import React, { lazy, Suspense } from 'react'
import { Button } from 'antd'
import message from '../common/message'
import { PlusOutlined } from '@ant-design/icons'
import Modal from '../common/modal'
import { refsStatic } from '../common/ref'
import { defaultBookmarkGroupId } from '../../common/constants'
import generate from '../../common/uid'
import copy from 'json-deep-copy'

// the AI category picker is the heaviest thing in this modal (antd Table +
// Select + the AI category formatters). The modal itself must stay mounted to
// serve its imperative `show()`, but its children never render while closed,
// so deferring here keeps that whole subtree out of the startup bundle.
const AICategorySelect = lazy(() => import('./common/ai-category-select.jsx'))

const e = window.translate

function defaultGroup () {
  return {
    id: defaultBookmarkGroupId,
    title: e(defaultBookmarkGroupId),
    color: '#0088cc',
    bookmarkIds: [],
    bookmarkGroupIds: []
  }
}

export default class BookmarkFromHistoryModal extends React.PureComponent {
  state = {
    visible: false,
    tab: null,
    selectedCategory: defaultBookmarkGroupId
  }

  componentDidMount () {
    refsStatic.add('bookmark-from-history-modal', this)
  }

  show (tab) {
    this.setState({
      visible: true,
      tab: upgradeSshBookmark(copy(tab)),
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

    const r = {
      ...tab,
      id: generate()
    }
    delete r.parentId
    delete r.category
    return r
  }

  handleConfirm = () => {
    const { tab, selectedCategory } = this.state
    if (!tab) {
      return
    }

    const { store } = window
    // A peer can replace every folder while the dialog is open.
    const existing = store.bookmarkGroups.find(g => g.id === selectedCategory) ||
      store.bookmarkGroups.find(g => g.id === defaultBookmarkGroupId)
    const group = existing || defaultGroup()
    const bookmark = this.buildBookmark()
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
    const categories = bookmarkGroups.some(g => g.id === defaultBookmarkGroupId)
      ? bookmarkGroups
      : [defaultGroup(), ...bookmarkGroups]

    const modalProps = {
      open: visible,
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
            <Suspense fallback={null}>
              <AICategorySelect
                bookmarkGroups={categories}
                value={selectedCategory}
                onChange={(val) => this.setState({ selectedCategory: val })}
              />
            </Suspense>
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
