import { PanelDragHandle } from '../common/drag-handle'

export default function SidePanel (props) {
  function onResize (width) {
    props.setLeftSidePanelWidth(width)
    window.store.onResize()
  }

  return (
    <div {...props.sideProps} draggable={false}>
      {!props.isMobile && (
        <PanelDragHandle
          hidden={!props.pinned}
          min={200}
          max={props.maxLeftSidePanelWidth}
          value={props.leftSidePanelWidth}
          getSavedValue={() => window.store._leftSidePanelWidth}
          onResize={onResize}
        />
      )}
      {props.children}
    </div>
  )
}
