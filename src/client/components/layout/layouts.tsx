import type { CSSProperties, ReactNode } from 'react'
import type { SplitLayout } from '../../common/constants/layout'
import type { ClientStore } from '../../types/platform'
import type layoutAlg from './layout-alg'
import LayoutItem from './layout-item'
import pixed from './pixed'
import { getSplitAxes } from './layout-splits.ts'
import DragHandle from '../common/drag-handle'

interface Props extends ReturnType<typeof layoutAlg> {
  children: readonly ReactNode[]
  store: ClientStore
  layout: SplitLayout
  layoutStyle: CSSProperties & { '--sidebar-inset': string }
  splits: number[]
}

export default function LayoutWrap (props: Props) {
  const {
    children,
    store,
    layout,
    wrapStyles,
    handleStyles,
    layoutStyle,
    splits
  } = props
  const axes = getSplitAxes(layout)
  const wrapStyle = {
    className: 'layout-wrap layout-wrap-' + layout,
    style: layoutStyle
  }
  return (
    <div {...wrapStyle}>
      {
        wrapStyles.map((style, i) => {
          const itemProps = {
            style: pixed(style),
            className: 'layout-item v' + (i + 1),
            batch: i
          }
          return (
            <LayoutItem
              key={i + 'layout-item'}
              {...itemProps}
            >
              {children[i] || null}
            </LayoutItem>
          )
        })
      }
      {
        axes.map((axis, i) => (
          <DragHandle
            key={layout + '-' + i}
            className={`layout-handle h${i + 1} layout-handle-${axis}`}
            data-layout={layout}
            data-index={i}
            data-axis={axis}
            style={pixed(handleStyles[i])}
            axis={axis}
            value={splits[i] * 100}
            onResize={(value, finished, total) => {
              store.setLayoutSplit(i, value / 100, total)
              if (finished) store.saveLayoutSplits()
            }}
            onResizeCancel={() => {
              // The original split can predate a window resize. Restore it
              // without clamping it to the current minimum pane width.
              store.layoutSplits = { ...store.layoutSplits, [layout]: splits }
            }}
            onReset={total => {
              store.resetLayoutSplit(i, total)
              store.saveLayoutSplits()
            }}
          />
        ))
      }
    </div>
  )
}
