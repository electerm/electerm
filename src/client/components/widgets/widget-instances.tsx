import WidgetInstance from './widget-instance'
import type { DataId } from '../../common/bookmark-types'
import type { WidgetInstance as Instance } from '../../types/widgets'

interface Props {
  widgetInstances: readonly Instance[]
  activeItemId?: DataId
  onClickItem: (item: Instance) => void
}

export default function WidgetInstances ({ widgetInstances, activeItemId, onClickItem }: Props) {
  return widgetInstances.map(item => (
    <WidgetInstance
      key={item.id}
      item={item}
      active={activeItemId === item.id}
      onClick={onClickItem}
    />
  ))
}
