import createTitle from '../../common/create-title'
import type { StoreTab } from '../../store/init-state'

export function createTransferProps (props: { tab: StoreTab }) {
  return {
    title: createTitle(props.tab, false),
    tabId: props.tab.id
  }
}
