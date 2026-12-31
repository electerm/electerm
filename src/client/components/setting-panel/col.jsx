/**
 * Two column layout with a draggable split on wide panels.
 * Each column mounts on first use and stays mounted so
 * back navigation and rotation preserve drafts, search and scroll. Visibility
 * follows the 800px media query in setting-wrap.styl:
 * - desktop (>800px): both columns side by side, breadcrumb hidden
 * - mobile menu view (`setting-view-menu`): left menu fills the panel
 * - mobile content view (`setting-view-content`): breadcrumb on top
 *   (click it to go back to the menu) + right content scrolls below
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { auto } from 'manate/react'
import { settingMap, settingPanelMobileBreakpoint } from '../../common/constants'
import * as ls from '../../common/safe-local-storage'
import DragHandle from '../common/drag-handle'
import Placeholder from '../common/placeholder'
import SettingMobileBreadcrumb from './setting-mobile-breadcrumb'

const e = window.translate
const minRight = 450
const defaultWidths = {
  [settingMap.setting]: 230,
  [settingMap.bookmarks]: 440
}

function useVisited (visible) {
  const [visited, setVisited] = useState(visible)
  if (visible && !visited) setVisited(true)
  return visible || visited
}

function SettingCol (props) {
  const store = window.store
  const { settingTab } = store
  const singleColumn = store.innerWidth <= settingPanelMobileBreakpoint
  const content = (props.mobileView || store.settingMobileView) === 'content'
  const showMenu = useVisited(!singleColumn || !content)
  const showEditor = useVisited(!singleColumn || content)
  const resizable = props.resizable !== false && !singleColumn
  const key = 'setting-split-' + settingTab
  const [savedRatio, setSavedRatio] = useState(() => {
    const saved = Number(ls.getItem(key))
    return saved > 0 && saved < 1 ? saved : null
  })
  const [preview, setPreview] = useState(null)
  const panel = useRef(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!resizable) return
    // A short drawer can have a scrollbar even when the window width is unchanged.
    const element = panel.current
    setWidth(element.clientWidth)
    const observer = new window.ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [resizable])
  // The list tabs also need space for toolbars and theme pagination.
  const minLeft = settingTab === settingMap.setting ? 200 : 300
  const maxLeft = width - minRight
  const canResize = resizable && width > settingPanelMobileBreakpoint && maxLeft > minLeft
  useLayoutEffect(() => {
    // Removing the handle during a drag also removes its pointer-up listener.
    if (!canResize) setPreview(null)
  }, [canResize])
  // Clamp only the displayed width so widening the window restores the split.
  const ratio = preview ?? savedRatio
  const preferred = ratio ? ratio * width : defaultWidths[settingTab] || 340
  const left = Math.max(minLeft, Math.min(maxLeft, preferred))

  function resize (value, finished) {
    // DragHandle keeps the callback from pointer-down, so left is the starting
    // width. Returning to it should preserve the original ratio or default.
    const moved = value !== left
    const next = value / width
    setPreview(moved && !finished ? next : null)
    if (moved && finished) {
      setSavedRatio(next)
      ls.setItem(key, next)
    }
  }

  function reset () {
    setSavedRatio(null)
    window.localStorage.removeItem(key)
  }

  const {
    title,
    name
  } = store.settingItem
  const label = title || name || e('new')
  const viewCls = content
    ? 'setting-view-content'
    : 'setting-view-menu'
  return (
    <div ref={panel} className={`setting-col ${viewCls}`} style={{ '--setting-left-width': left + 'px' }}>
      <SettingMobileBreadcrumb
        onBack={props.onBack || store.backToSettingMenu}
        parentLabel={props.parentLabel || e(store.settingTab)}
        currentLabel={props.currentLabel || label}
      />
      <div className='setting-row setting-row-left'>
        {showMenu && props.children[0]}
      </div>
      {canResize && (
        <DragHandle
          className='setting-handle'
          unit='px'
          value={left}
          min={minLeft}
          max={maxLeft}
          onResize={resize}
          onReset={reset}
        />
      )}
      <div className='setting-row setting-row-right'>
        <div className='setting-col-content'>
          {showEditor && props.children[1]}
        </div>
        {showEditor && !props.hidePlaceholder && (
          <div className='setting-col-placeholder'>
            <Placeholder />
          </div>
        )}
      </div>
    </div>
  )
}

export default auto(SettingCol)
