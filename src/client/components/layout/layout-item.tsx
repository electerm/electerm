import type { CSSProperties, DragEvent, ReactNode } from 'react'
import { dropTab } from '../tabs/on-tab-drop.ts'

interface Props {
  batch: number
  children: ReactNode
  className: string
  style: CSSProperties
}

type PaneDrag = DragEvent<globalThis.HTMLDivElement>

function onDragEnter (e: PaneDrag) {
  e.currentTarget.classList.add('drag-over')
}

function clearHighlight (e: PaneDrag) {
  e.currentTarget.classList.remove('drag-over')
}

function onDragEnd (e: PaneDrag) {
  clearHighlight(e)
  e.dataTransfer?.clearData()
}

export default function LayoutItem ({ children, batch, ...itemProps }: Props) {
  function onDrop (e: PaneDrag) {
    clearHighlight(e)
    dropTab(e, batch)
  }
  return (
    <div
      {...itemProps}
      data-touch-drop='tab'
      onDragEnter={onDragEnter}
      onDragLeave={clearHighlight}
      onDragEnd={onDragEnd}
      onDrop={onDrop}
    >
      {children}
    </div>
  )
}
