import { createContext, useContext, type ReactNode } from 'react'
import { auto } from '@electerm/manate/react'
import { countBookmarkTabs } from '../../common/get-source-bookmark'
import type { BookmarkId } from '../../store/init-state'

interface SessionCountProps {
  children: ReactNode
  sessionsLabel: string
}

const SessionCounts = createContext<{
  counts: ReadonlyMap<BookmarkId, number>
  sessionsLabel: string
} | null>(null)

// Observe tab membership outside the tree so opening a tab doesn't rebuild
// the filtered rows. Only the visible badges need to read the new counts.
export const BookmarkSessionCounts = auto(function BookmarkSessionCounts ({ children, sessionsLabel }: SessionCountProps) {
  const counts = countBookmarkTabs(window.store.tabs)
  return <SessionCounts.Provider value={{ counts, sessionsLabel }}>{children}</SessionCounts.Provider>
})

export default function BookmarkSessionCount ({ id }: { id: BookmarkId }) {
  const context = useContext(SessionCounts)
  if (!context) return null
  const count = context.counts.get(id)
  if (!count) return null
  const label = `${context.sessionsLabel}: ${count}`
  return (
    <span className='bookmark-session-count' title={label} role='img' aria-label={label}>
      {count}
    </span>
  )
}
