/**
 * Two column layout with a draggable split on wide panels.
 * Both columns stay mounted on desktop and mobile — which part is visible is
 * pure CSS driven by the 800px media query in setting-wrap.styl (not the
 * global `.is-mobile` class, which matches a different breakpoint), so a
 * resize across the breakpoint never remounts the forms:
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

function SettingCol (props) {
  const store = window.store
  const { settingTab } = store
  const key = 'setting-split-' + settingTab
  const [ratio, setRatio] = useState(() => {
    const saved = Number(ls.getItem(key))
    return saved > 0 && saved < 1 ? saved : null
  })
  const panel = useRef(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (props.resizable === false) return
    // A short drawer can have a scrollbar even when the window width is unchanged.
    const element = panel.current
    setWidth(element.clientWidth)
    const observer = new window.ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [props.resizable])
  // The list tabs also need space for toolbars and theme pagination.
  const minLeft = settingTab === settingMap.setting ? 200 : 300
  const maxLeft = width - minRight
  const canResize = props.resizable !== false && width > settingPanelMobileBreakpoint && maxLeft > minLeft
  // Clamp only the displayed width so widening the window restores the split.
  const preferred = ratio ? ratio * width : defaultWidths[settingTab] || 340
  const left = Math.max(minLeft, Math.min(maxLeft, preferred))

  function resize (value, finished) {
    // DragHandle keeps this callback from pointer-down. Undo the preview if the
    // pointer returns to the starting split, which may be clamped or a default.
    if (value === left) {
      setRatio(ratio)
      return
    }
    const next = value / width
    setRatio(next)
    if (finished) ls.setItem(key, next)
  }

  function reset () {
    setRatio(null)
    window.localStorage.removeItem(key)
  }

  const {
    title,
    name
  } = store.settingItem
  const label = title || name || e('new')
  const viewCls = (props.mobileView || store.settingMobileView) === 'content'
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
        {props.children[0]}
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
          {props.children[1]}
        </div>
        {!props.hidePlaceholder && (
          <div className='setting-col-placeholder'>
            <Placeholder />
          </div>
        )}
      </div>
    </div>
  )
}

export default auto(SettingCol)
