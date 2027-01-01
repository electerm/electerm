import { splitConfig } from '../../common/constants/layout.js'
import LayoutItem from './layout-item'
import pixed from './pixed'
import { getSplitAxes } from './layout-splits.js'
import DragHandle from '../common/drag-handle'

export default function LayoutWrap (props) {
  const {
    children,
    store,
    layout,
    wrapStyles,
    handleStyles,
    layoutStyle,
    splits
  } = props
  const { children: childrenCount } = splitConfig[layout]
  const axes = getSplitAxes(layout)
  const wrapStyle = {
    className: 'layout-wrap layout-wrap-' + layout,
    style: layoutStyle
  }
  return (
    <div {...wrapStyle}>
      {
        new Array(childrenCount).fill(0).map((v, i) => {
          const itemProps = {
            i,
            style: pixed(wrapStyles[i]),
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
