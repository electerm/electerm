export const rowHeight = 36 // 32px row + 4px margin
const overscan = 5

export default function PagedList ({ list, renderItem, containerHeight, scrollTop, hasParent }) {
  const offset = scrollTop - (hasParent ? rowHeight : 0)
  const start = Math.min(list.length, Math.max(0, Math.floor(offset / rowHeight) - overscan))
  const end = Math.min(list.length, Math.max(start, Math.ceil((offset + containerHeight) / rowHeight) + overscan + 1))
  return (
    <div>
      <div style={{ height: start * rowHeight }} />
      {list.slice(start, end).map((item, index) => renderItem(item, start + index))}
      <div style={{ height: (list.length - end) * rowHeight }} />
    </div>
  )
}
