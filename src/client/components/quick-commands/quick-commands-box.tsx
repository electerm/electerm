/**
 * quick commands panel
 *
 * The panel has two homes: the floating footer box (default) and the right side
 * panel. Which one it is in is a stored preference
 * (store.quickCommandsInRightPanel), so the same component renders both —
 * `inline` drops the floating box and lets the right panel's own container wrap
 * the panel body.
 */

import { useState, type ChangeEvent, type CSSProperties } from 'react'
import { auto } from '@electerm/manate/react'
import {
  quickCommandLabelsLsKey,
  pinnedQuickCommandBarKey
} from '../../common/constants'
import { sortBy } from 'lodash-es'
import { Button, Input, Select, Space, Flex } from 'antd'
import * as ls from '../../common/safe-local-storage'
import CmdItem from './quick-command-item'
import QmLabelGroup from './qm-label-group'
import { getQuickCommandTags, groupByLabel, hasLabels } from '../../common/quick-command-groups'
import {
  EditOutlined,
  CloseCircleOutlined,
  PushpinOutlined,
  TagsOutlined,
  VerticalLeftOutlined,
  VerticalAlignBottomOutlined
} from '@ant-design/icons'
import classNames from 'classnames'
import { commandDragHandlers } from './on-drop.ts'
import type { ClientStore } from '../../types/platform'
import type { DataId } from '../../common/bookmark-types'
import './qm.styl'

const e = window.translate
const addQuickCommands = 'addQuickCommands'
const { Option } = Select

type Command = ClientStore['quickCommands'][number]

export default auto(function QuickCommandsFooterBox (props: { store: ClientStore, inline?: boolean }) {
  const { store, inline } = props
  const [keyword, setKeyword] = useState('')
  const [label, setLabel] = useState<string | undefined>(ls.getItem(quickCommandLabelsLsKey))
  // read through the store so the panel re-renders on its own: it is rendered
  // in two different places (footer box and right panel), and only one of them
  // gets props from the layout
  const {
    openQuickCommandBar,
    pinnedQuickCommandBar,
    qmSortByFrequency,
    quickCommandsInRightPanel,
    inActiveTerminal,
    leftSidePanelWidth,
    leftSideBarWidth,
    openedSideBar,
    rightPanelVisible,
    rightPanelPinned,
    rightPanelWidth,
    isMobile
  } = store

  const visible = inline
    ? store.rightPanelTab === 'quickCommands'
    : !quickCommandsInRightPanel && (openQuickCommandBar || pinnedQuickCommandBar) && inActiveTerminal
  if (!visible) return null

  const all = store.currentQuickCommands
  const quickCommandTags = getQuickCommandTags(all)

  function handleTogglePinned () {
    const current = !window.store.pinnedQuickCommandBar
    ls.setItem(pinnedQuickCommandBarKey, current ? 'y' : 'n')
    window.store.pinnedQuickCommandBar = current
  }

  function handleSelect (id: DataId) {
    const {
      store
    } = window
    if (id === addQuickCommands) {
      store.handleOpenQuickCommandsSetting()
    } else {
      if (!inline && !pinnedQuickCommandBar) {
        store.openQuickCommandBar = false
      }
      store.runQuickCommandItem(id)
    }
  }

  function handleClose () {
    ls.setItem(pinnedQuickCommandBarKey, 'n')
    window.store.pinnedQuickCommandBar = false
    window.store.openQuickCommandBar = false
  }

  // record what is typed in the active tab. The floating box would cover the
  // terminal, so it closes unless pinned.
  function handleRecord () {
    const { store } = window
    store.openQuickCommandBar = false
    store.startQuickCommandRecording()
  }

  function handleChange (e: ChangeEvent<globalThis.HTMLInputElement>) {
    setKeyword(e.target.value)
  }

  function handleChangeLabels (v: string | undefined) {
    ls.setItem(quickCommandLabelsLsKey, v || '')
    setLabel(v)
  }

  // Dock the panel into the right side panel. The footer box unmounts on the
  // way out (it is gated on quickCommandsInRightPanel), so there is nothing to
  // clean up here — unlike the cmd history popover, which has to be closed.
  function handleMoveToRightPanel () {
    window.store.moveQuickCommandsToRightPanel()
  }

  function renderNoCmd () {
    return (
      <div className='pd1'>
        <Button
          type='primary'
          onClick={window.store.handleOpenQuickCommandsSetting}
        >
          {e(addQuickCommands)}
        </Button>
      </div>
    )
  }

  function renderItem (item: Command) {
    return (
      <CmdItem
        item={item}
        key={typeof item.id + ':' + item.id}
        onSelect={handleSelect}
        // grouped, a drop only reorders the flat list, which does not show
        draggable={!qmSortByFrequency && !store.qmGroupByLabel}
        handleDragOver={commandDragHandlers.onDragOver}
        handleDragStart={commandDragHandlers.onDragStart}
        handleDragEnter={commandDragHandlers.onDragEnter}
        handleDragLeave={commandDragHandlers.onDragLeave}
        handleDrop={commandDragHandlers.onDrop}
      />
    )
  }

  // under label headings, unless turned off or nothing has a label. A
  // search opens every heading so no match is hidden.
  function renderList (list: readonly Command[]) {
    if (!store.qmGroupByLabel || !hasLabels(list)) {
      return list.map(renderItem)
    }
    const collapsedLabels = store.qmCollapsedLabels
    return groupByLabel(list, label ? [label] : []).map(g => (
      <QmLabelGroup
        key={'qmg-' + g.label}
        label={g.label}
        count={g.items.length}
        collapsed={!keyword && collapsedLabels.includes(g.label)}
      >
        {g.items.map(renderItem)}
      </QmLabelGroup>
    ))
  }

  function renderTag (tag: string) {
    return (
      <Option
        value={tag}
        key={'tag-' + tag}
      >
        {tag}
      </Option>
    )
  }

  function filterArray (array: readonly Command[], keyword: string, label?: string) {
    if (!keyword && !label) return array
    return array.filter(obj => {
      const nameMatches = !keyword ||
        (obj.name || '').toLowerCase().includes(keyword) ||
        (obj.commands || []).some(cmd =>
          (cmd.command || cmd.key || cmd.text || '').toLowerCase().includes(keyword) ||
          (cmd.name || '').toLowerCase().includes(keyword)
        )
      const labelMatches = !label || (obj.labels || []).includes(label)
      return nameMatches && labelMatches
    })
  }

  // The two "move" icons are mirror images and sit in the same slot: the footer
  // box offers to dock the panel into the right side panel, the docked panel
  // offers to hand it back to the footer. Same glyph pair as the cmd history
  // panel (cmd-history.jsx), so the two panels read the same way.
  // Note VerticalLeftOutlined is the one whose bar is on the right (arrow
  // pointing right); VerticalAlignBottomOutlined points at the footer.
  function renderMoveIcon () {
    if (inline) {
      return (
        <VerticalAlignBottomOutlined
          className='qm-move-icon pointer'
          title={e('moveToFooter')}
          onClick={() => window.store.moveQuickCommandsToFooter()}
        />
      )
    }
    return (
      <VerticalLeftOutlined
        className='qm-move-icon pointer'
        title={e('moveToRightPanel')}
        onClick={handleMoveToRightPanel}
      />
    )
  }

  // Docked, the right panel owns the pin and the close button (both live in its
  // title bar), so the panel keeps only the actions that are about the quick
  // commands themselves. A pin left over from the footer is kept in the store
  // and comes back with the panel, so nothing is silently lost.
  function renderActions () {
    const tp = pinnedQuickCommandBar
      ? 'primary'
      : 'text'
    return (
      <div className='qm-panel-actions mg2l'>
        {renderMoveIcon()}
        <Space.Compact>
          {
            !inline && (
              <Button
                onClick={handleTogglePinned}
                icon={<PushpinOutlined />}
                type={tp}
              />
            )
          }
          <Button
            onClick={handleRecord}
            icon={<span className='qm-rec-dot' />}
            disabled={!!store.qmRecording}
            title={e('record')}
            className='qm-record-btn'
          />
          <Button
            onClick={window.store.handleOpenQuickCommandsSetting}
            icon={<EditOutlined />}
          />
          {
            !inline && (
              <Button
                onClick={handleClose}
                icon={<CloseCircleOutlined />}
              />
            )
          }
        </Space.Compact>
      </div>
    )
  }

  const keyword0 = keyword.toLowerCase()
  const filtered = filterArray(all, keyword0, label)
  const sorted = qmSortByFrequency
    ? sortBy(filtered, (obj) => -(obj.clickCount || 0))
    : filtered
  const sprops = {
    value: label,
    onChange: handleChangeLabels,
    placeholder: e('labels'),
    className: 'qm-label-select',
    allowClear: true
  }
  const cls = classNames('qm-list-wrap')
  const type = qmSortByFrequency ? 'primary' : 'default'
  // Mirrors the footer's left offset. Mobile reserves nothing for the side
  // panel — it is a full-screen drawer there (store.leftSidePanelWidth returns
  // the viewport width), so adding it would push the popup off-screen.
  const w = openedSideBar && !isMobile
    ? leftSideBarWidth + leftSidePanelWidth
    : leftSideBarWidth
  // Keep the popup's horizontal extent in step with the footer (same `w`
  // expression above). A pinned right panel is a dock that reserves its width
  // in layout.jsx, so give that width up here too — otherwise the popup's right
  // end slides under the dock. Unpinned is an overlay and reserves nothing, and
  // mobile is excluded to match layout.jsx.
  const qmStyle: CSSProperties = {
    left: w
  }
  if (rightPanelVisible && rightPanelPinned && !isMobile) {
    qmStyle.right = rightPanelWidth
  }
  const qmProps = {
    className: 'qm-wrap-tooltip',
    style: qmStyle
  }

  const content = (
    <div className='pd2'>
      <Flex justify='space-between' className='qm-flex'>
        <Input.Search
          value={keyword}
          onChange={handleChange}
          placeholder=''
          className='qm-search-input'
        />
        <Flex gap='small'>
          <Select
            {...sprops}
          >
            {quickCommandTags.map(
              renderTag
            )}
          </Select>
          <Button
            type={type}
            onClick={window.store.handleSortByFrequency}
          >
            {e('sortByFrequency')}
          </Button>
          <Button
            type={store.qmGroupByLabel ? 'primary' : 'default'}
            icon={<TagsOutlined />}
            title={e('group')}
            onClick={() => window.store.setQmGroupByLabel(!store.qmGroupByLabel)}
            className='qm-group-btn'
          />
        </Flex>
        {renderActions()}
      </Flex>
      <div className={cls}>
        {renderList(sorted)}
        {
          !sorted.length && renderNoCmd()
        }
      </div>
    </div>
  )

  // docked in the right side panel: no floating box, no pin/close of its own —
  // the right panel decides when this is on screen, via store.rightPanelTab
  if (inline) {
    return (
      <div className='qm-panel-in-right-panel'>
        {content}
      </div>
    )
  }

  return (
    <div
      {...qmProps}
    >
      {content}
    </div>
  )
})
