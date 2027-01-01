import type { HistoryEntry } from '../../store/init-state'
import HistoryItem from '../sidebar/history-item'

export default function HistorySubMenu (props: { history: readonly HistoryEntry[], onClose: () => void }) {
  return (
    <div className='sub-context-menu'>
      {
        props.history.map(item => {
          return (
            <HistoryItem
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
