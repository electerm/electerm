/**
 * history select
 */

import { useState, useEffect } from 'react'
import type { ClientStore } from '../../types/platform'
import { auto } from '@electerm/manate/react'
import { UnorderedListOutlined } from '@ant-design/icons'
import SwitchLabel from '../common/switch'
import HistoryItem from './history-item'
import { getItemJSON, setItemJSON } from '../../common/safe-local-storage.ts'
import '../setting-panel/list.styl'

const SORT_BY_FREQ_KEY = 'electerm-history-sort-by-frequency'

interface Props {
  store?: ClientStore
  sort?: boolean
}

export default auto(function HistoryPanel (props: Props) {
  const { store } = window
  const [sortByFrequency, setSortByFrequency] = useState(() => {
    return !!getItemJSON(SORT_BY_FREQ_KEY, false)
  })

  useEffect(() => {
    setItemJSON(SORT_BY_FREQ_KEY, sortByFrequency)
  }, [sortByFrequency])

  const {
    history
  } = store
  // doubleClickToOpenBookmark: a single click only marks the row, the session
  // opens on a double click. Touch devices have no double click, so the setting
  // is ignored there. Read here rather than in HistoryItem because this
  // component is `auto` — it re-renders when the input modality flips.
  const openOnDoubleClick = !!store.config.doubleClickToOpenBookmark &&
    !store.isTouchDevice
  let arr = store.config.disableConnectionHistory ? [] : history
  if (sortByFrequency) {
    arr = [...arr].sort((a, b) => Number(b.count) - Number(a.count))
  }

  const handleSortByFrequencyChange = (checked: boolean) => {
    setSortByFrequency(checked)
  }

  const handleClearHistory = () => {
    store.clearHistory()
  }
  const e = window.translate
  function renderHeader () {
    if (!arr.length) {
      return null
    }
    return (
      <div className='history-header pd2x pd2b'>
        <div className='history-sort'>
          <SwitchLabel
            checked={sortByFrequency}
            onChange={handleSortByFrequencyChange}
            size='small'
            label={e('sortByFrequency')}
          />
        </div>
        <UnorderedListOutlined
          {...clearIconProps}
        />
      </div>
    )
  }
  const clearIconProps = {
    className: 'history-clear-icon pointer clear-ai-icon icon-hover',
    title: window.translate('clear'),
    onClick: handleClearHistory
  }
  return (
    <div
      className='sidebar-panel-history'
    >
      {renderHeader()}
      <div className='history-body'>
        {
          arr.map((item, i) => {
            return (
              <HistoryItem
                key={item.id}
                item={item}
                openOnDoubleClick={openOnDoubleClick}
              />
            )
          })
        }
      </div>
    </div>
  )
})
