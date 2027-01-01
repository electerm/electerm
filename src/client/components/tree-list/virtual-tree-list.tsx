import useDragWindow from '../common/use-drag-window'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { TreeRow } from './tree-list-rows'

interface Props {
  items: readonly TreeRow[]
  rowHeight: number
  containerRef: RefObject<globalThis.HTMLElement | null>
  overscan?: number
  renderItem: (item: TreeRow, index: number) => ReactNode
  insertionGap?: { index: number, height: number } | null
}

function getMetrics (container: globalThis.HTMLElement | null, rowHeight: number) {
  return {
    scrollTop: container?.scrollTop || 0,
    viewportHeight: container?.clientHeight || rowHeight * 12
  }
}

export default function VirtualTreeList (props: Props) {
  const {
    items,
    rowHeight,
    containerRef,
    overscan = 8,
    renderItem,
    insertionGap
  } = props
  const frameRef = useRef(0)
  const [metrics, setMetrics] = useState(() => {
    return getMetrics(containerRef.current, rowHeight)
  })

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }

    const update = () => {
      setMetrics(prev => {
        const next = getMetrics(container, rowHeight)
        return prev.scrollTop === next.scrollTop &&
          prev.viewportHeight === next.viewportHeight
          ? prev
          : next
      })
    }

    const scheduleUpdate = () => {
      window.cancelAnimationFrame(frameRef.current)
      frameRef.current = window.requestAnimationFrame(update)
    }

    update()
    container.addEventListener('scroll', scheduleUpdate, { passive: true })

    let resizeObserver: ResizeObserver | undefined
    if (window.ResizeObserver) {
      resizeObserver = new window.ResizeObserver(scheduleUpdate)
      resizeObserver.observe(container)
    }
    window.addEventListener('resize', scheduleUpdate)

    return () => {
      window.cancelAnimationFrame(frameRef.current)
      container.removeEventListener('scroll', scheduleUpdate)
      resizeObserver?.disconnect()
      window.removeEventListener('resize', scheduleUpdate)
    }
  }, [containerRef, rowHeight])

  const gapIndex = insertionGap?.index ?? Number.POSITIVE_INFINITY
  const gapHeight = insertionGap?.height || 0
  const gapTop = Number.isFinite(gapIndex)
    ? gapIndex * rowHeight
    : Number.POSITIVE_INFINITY
  const { scrollTop, viewportHeight } = metrics
  const adjustedScrollTop = scrollTop > gapTop
    ? scrollTop - gapHeight
    : scrollTop
  const adjustedViewportBottom = scrollTop + viewportHeight > gapTop
    ? scrollTop + viewportHeight - gapHeight
    : scrollTop + viewportHeight
  const startIndex = Math.max(0, Math.floor(adjustedScrollTop / rowHeight) - overscan)
  const endIndex = Math.min(
    items.length,
    Math.ceil(adjustedViewportBottom / rowHeight) + overscan
  )
  const { indices, dragProps } = useDragWindow(startIndex, endIndex, items.length)
  const totalHeight = items.length * rowHeight + gapHeight

  if (!items.length && !gapHeight) {
    return null
  }

  return (
    <div
      {...dragProps}
      className='tree-list-virtual-spacer'
      style={{ height: totalHeight }}
    >
      {
        indices.map(index => {
          const item = items[index]
          const top = index * rowHeight + (index >= gapIndex ? gapHeight : 0)
          const count = item.isGroup ? item.descendantCount || 0 : 0
          const childGap = index < gapIndex && gapIndex <= index + count ? gapHeight : 0
          const style: CSSProperties & { '--tree-subtree-offset'?: string } = {
            top,
            height: rowHeight,
            '--tree-subtree-offset': count ? (count * rowHeight + childGap) + 'px' : undefined
          }
          return (
            <div
              key={item.key}
              data-virtual-index={index}
              className={count ? 'tree-list-virtual-row has-visible-children' : 'tree-list-virtual-row'}
              style={style}
            >
              {renderItem(item, index)}
            </div>
          )
        })
      }
    </div>
  )
}
