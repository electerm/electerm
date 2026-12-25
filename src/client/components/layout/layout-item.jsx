import { dropTab } from '../tabs/on-tab-drop.js'

export default function LayoutItem (props) {
  const {
    children,
    i,
    batch,
    ...itemProps
  } = props

  function getDom () {
    return document.querySelector(`.layout-item.v${batch + 1}`)
  }

  function onDrop (e) {
    clearCls()
    dropTab(e, batch)
  }

  function clearCls () {
    getDom()?.classList.remove('drag-over')
  }

  function addCls () {
    getDom()?.classList.add('drag-over')
  }

  function onDragEnter () {
    addCls()
  }

  function onDragLeave (e) {
    clearCls()
  }

  function onDragEnd (e) {
    clearCls()
    e && e.dataTransfer && e.dataTransfer.clearData()
  }
  return (
    <div
      {...itemProps}
      data-touch-drop='tab'
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragEnd={onDragEnd}
      onDrop={onDrop}
    >
      {children}
    </div>
  )
}
