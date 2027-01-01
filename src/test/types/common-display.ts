import { createElement, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import { ColorPicker } from '../../client/components/bookmark-form/common/color-picker.tsx'
import AppearancePicker from '../../client/components/common/appearance-picker.tsx'
import DragHandle, { PanelDragHandle } from '../../client/components/common/drag-handle.tsx'
import highlight from '../../client/components/common/highlight.tsx'
import MarkdownLink from '../../client/components/common/markdown-link.tsx'
import ResponsiveTabs from '../../client/components/common/responsive-tabs.tsx'
import ZoomControl from '../../client/components/common/zoom-control.tsx'

createElement(DragHandle, {
  axis: 'y',
  unit: '%',
  value: 50,
  onResize: (value, finished, total) => {
    finished satisfies boolean
    Math.round(value * total / 100)
  },
  onReset: total => total.toFixed()
})
createElement(PanelDragHandle, {
  hidden: false,
  reverse: true,
  value: window.store.rightPanelWidth,
  getSavedValue: () => window.store._rightPanelWidth,
  onResize: width => window.store.setRightSidePanelWidth(width)
})
// @ts-expect-error A resize handle supports percentages and pixels.
createElement(DragHandle, { value: 10, unit: 'em', onResize: Math.round })

createElement(ColorPicker, { inline: true, onChange: color => color.trim() })
createElement(AppearancePicker, {
  onColorChange: color => color.trim(),
  onIconChange: icon => icon.trim()
})
createElement(ResponsiveTabs, {
  isMobile: true,
  activeKey: 'color',
  items: [{ key: 'color', label: 'Color' }],
  onChange: key => key.trim()
})
createElement(ZoomControl, { value: 1, onChange: zoom => zoom.toFixed(2) })
// @ts-expect-error Zoom is a numeric scale factor.
createElement(ZoomControl, { value: '100%', onChange: Math.round })
MarkdownLink satisfies Components['a']
highlight('remote session', ['remote', 'session'] as const) satisfies ReactNode
// @ts-expect-error Search keywords must be strings.
highlight('remote session', [1])
