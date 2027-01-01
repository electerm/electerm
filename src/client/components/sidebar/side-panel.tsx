import { PanelDragHandle } from '../common/drag-handle'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import type { ClientStore } from '../../types/platform'

interface Props extends Pick<ClientStore,
  'setLeftSidePanelWidth' | 'leftSidePanelWidth' | 'maxLeftSidePanelWidth' | 'isMobile' | 'pinned'> {
  sideProps: Pick<ComponentPropsWithoutRef<'div'>, 'className' | 'style'>
  children: ReactNode
}

export default function SidePanel (props: Props) {
  function onResize (width: number) {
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
