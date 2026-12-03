import { aiSuggestionsCache } from '../../common/cache'
import { useState } from 'react'
import { Button } from 'antd'

const e = window.translate

export default function AiCache () {
  const [count, setCount] = useState(() => aiSuggestionsCache.cache.size)

  function handleClick () {
    aiSuggestionsCache.clear()
    setCount(0)
  }

  return (
    <div className='preferences-row'>
      <span className='preferences-label'>{e('aiSuggestionsCache')} · {count}</span>
      <div className='preferences-control'>
        <Button onClick={handleClick} disabled={!count}>{e('clear')}</Button>
      </div>
    </div>
  )
}
