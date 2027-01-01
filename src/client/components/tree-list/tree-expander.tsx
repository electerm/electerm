import { memo, type MouseEvent } from 'react'
import type { StoredBookmarkGroup } from '../../store/init-state'

import {
  CaretDownOutlined,
  CaretRightOutlined
} from '@ant-design/icons'

interface Props {
  group: StoredBookmarkGroup
  hasChildren: boolean
  shouldOpen: boolean
  onExpand: (group: StoredBookmarkGroup) => void
  onUnExpand: (group: StoredBookmarkGroup) => void
}

function areEqual (prevProps: Props, nextProps: Props) {
  return prevProps.group?.id === nextProps.group?.id &&
    prevProps.hasChildren === nextProps.hasChildren &&
    prevProps.shouldOpen === nextProps.shouldOpen
}

function TreeExpander (props: Props) {
  const { group } = props

  function onExpand (e: MouseEvent<globalThis.HTMLDivElement>) {
    e.stopPropagation()
    props.onExpand(group)
  }

  function onUnExpand (e: MouseEvent<globalThis.HTMLDivElement>) {
    e.stopPropagation()
    props.onUnExpand(group)
  }

  if (!props.hasChildren) {
    return null
  }

  const shouldOpen = props.shouldOpen
  const Icon = shouldOpen
    ? CaretDownOutlined
    : CaretRightOutlined
  const func = shouldOpen
    ? onUnExpand
    : onExpand
  return (
    <div
      className='tree-expander pointer'
      onClick={func}
    >
      <Icon />
    </div>
  )
}

export default memo(TreeExpander, areEqual)
