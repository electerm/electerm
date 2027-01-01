import type { ChatEntry } from '../../store/ai-chat'
import { useLayoutEffect, useRef } from 'react'
import { auto } from '@electerm/manate/react'
import AIChatHistoryItem from './ai-chat-history-item'
import AiChatEmpty from './ai-chat-empty'

interface Props {
  history: readonly ChatEntry[]
  isAgent: boolean
  agentRunning: boolean
}

export default auto(function AIChatHistory ({ history, isAgent, agentRunning }: Props) {
  const historyRef = useRef<globalThis.HTMLDivElement>(null)

  const followStream = useRef(true)
  const lastId = history.at(-1)?.id
  const previousLastId = useRef(lastId)

  useLayoutEffect(() => {
    if (lastId !== previousLastId.current) followStream.current = true
    previousLastId.current = lastId
    if (historyRef.current && followStream.current) {
      historyRef.current.scrollTop = historyRef.current.scrollHeight
    }
  }, [history, lastId])
  if (!history.length) {
    return <AiChatEmpty isAgent={isAgent} />
  }
  return (
    <div
      ref={historyRef}
      className='ai-history-wrap'
      onScroll={({ currentTarget }) => {
        followStream.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 32
      }}
    >
      {
        history.map((item) => {
          return (
            <AIChatHistoryItem
              key={item.id}
              item={item}
              isAgent={isAgent}
              retryDisabled={item.mode === 'agent' && (!isAgent || agentRunning)}
            />
          )
        })
      }
    </div>
  )
})
