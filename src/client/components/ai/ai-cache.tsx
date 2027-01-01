import { aiSuggestionsCache } from '../../common/cache'
import { useSyncExternalStore } from 'react'
import { Button } from 'antd'

const e = window.translate

export default function AiCache () {
  const count = useSyncExternalStore(aiSuggestionsCache.subscribe, aiSuggestionsCache.getSize)

  function clearCache () {
    try {
      aiSuggestionsCache.clear()
    } catch (err) {
      window.store.onError(err)
    }
  }

  return (
    <div className='preferences-row'>
      <span className='preferences-label'>{e('aiSuggestionsCache')} · {count}</span>
      <div className='preferences-control'>
        <Button onClick={clearCache}>{e('clear')}</Button>
      </div>
    </div>
  )
}
