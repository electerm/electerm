import {
  splitConfig
} from '../../common/constants'
import LayoutItem from './layout-item'
import pixed from './pixed'
import { getSplitAxes } from './layout-splits.js'

const e = window.translate

export default function LayoutWrap (props) {
  const {
    children,
    layout,
    wrapStyles,
    handleStyles,
    layoutStyle,
    splits,
    onHandlePointerDown,
    onHandleKeyDown,
    onHandleDoubleClick
  } = props
  const {
    children: childrenCount,
    handle: handleCount
  } = splitConfig[layout]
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
        new Array(handleCount).fill(0).map((v, i) => {
          const axis = axes[i]
          const itemProps = {
            className: `layout-handle h${i + 1} layout-handle-${axis}`,
            'data-layout': layout,
            'data-index': i,
            'data-axis': axis,
            style: pixed(handleStyles[i]),
            role: 'separator',
            tabIndex: 0,
            title: e('resize'),
            'aria-label': e('resize'),
            'aria-orientation': axis === 'x' ? 'vertical' : 'horizontal',
            'aria-valuenow': Math.round(splits[i] * 100),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            onPointerDown: evt => onHandlePointerDown(evt, i),
            onKeyDown: evt => onHandleKeyDown(evt, i),
            onDoubleClick: evt => onHandleDoubleClick(evt, i)
          }
          return (
            <div
              key={i + 'layout-handle'}
              {...itemProps}
            >
              <div className='layout-handle-grip' />
            </div>
          )
        })
      }
    </div>
  )
}
