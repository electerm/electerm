import type { ReactNode } from 'react'
import type { DirectoryFile } from '../../types/sftp-view'
import useDragWindow from '../common/use-drag-window'

export const rowHeight = 36 // 32px row + 4px margin
const overscan = 5

interface Props {
  list: readonly DirectoryFile[]
  renderItem: (item: DirectoryFile, index: number) => ReactNode
  containerHeight: number
  scrollTop: number
  hasParent: boolean
}

export default function PagedList ({ list, renderItem, containerHeight, scrollTop, hasParent }: Props) {
  const offset = scrollTop - (hasParent ? rowHeight : 0)
  const start = Math.min(list.length, Math.max(0, Math.floor(offset / rowHeight) - overscan))
  const end = Math.min(list.length, Math.max(start, Math.ceil((offset + containerHeight) / rowHeight) + overscan + 1))
  const { indices, dragProps } = useDragWindow(start, end, list.length)
  const rows = []
  let next = 0
  for (const index of indices) {
    if (index > next) {
      rows.push(<div key={'gap-' + next} style={{ height: (index - next) * rowHeight }} />)
    }
    rows.push(renderItem(list[index], index))
    next = index + 1
  }
  return (
    <div {...dragProps}>
      {rows}
      <div style={{ height: (list.length - next) * rowHeight }} />
    </div>
  )
}
