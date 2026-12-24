import { createContext, useContext } from 'react'
import { auto } from 'manate/react'
import { countBookmarkTabs } from '../../common/get-source-bookmark'

const SessionCounts = createContext(null)

// Observe tab membership outside the tree so opening a tab doesn't rebuild
// the filtered rows. Only the visible badges need to read the new counts.
export const BookmarkSessionCounts = auto(function BookmarkSessionCounts ({ children, sessionsLabel }) {
  const counts = countBookmarkTabs(window.store.tabs)
  return <SessionCounts.Provider value={{ counts, sessionsLabel }}>{children}</SessionCounts.Provider>
})

export default function BookmarkSessionCount ({ id }) {
  const context = useContext(SessionCounts)
  const count = context?.counts.get(id)
  if (!count) return null
  const label = `${context.sessionsLabel}: ${count}`
  return (
    <span className='bookmark-session-count' title={label} role='img' aria-label={label}>
      {count}
    </span>
  )
}
