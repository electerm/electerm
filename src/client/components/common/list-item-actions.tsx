import type { MouseEvent, ReactNode } from 'react'

function stopRowClick (event: MouseEvent<globalThis.HTMLDivElement>) {
  event.stopPropagation()
}

export default function ListItemActions ({ children }: { children: ReactNode }) {
  return (
    <div className='list-item-actions' onClick={stopRowClick} onDoubleClick={stopRowClick}>
      {children}
    </div>
  )
}
