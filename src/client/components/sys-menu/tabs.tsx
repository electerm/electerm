import type { StoreTab } from '../../store/init-state'
import TabsSubMenuChild from './sub-tab-menu'

export default function TabsSubMenu (props: { tabs: readonly StoreTab[], onClose: () => void }) {
  return (
    <div className='sub-context-menu'>
      {
        props.tabs.map(item => {
          return (
            <TabsSubMenuChild
              key={item.id}
              item={item}
              onClose={props.onClose}
            />
          )
        })
      }
    </div>
  )
}
