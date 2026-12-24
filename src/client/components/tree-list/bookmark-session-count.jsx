import { createContext, useContext } from 'react'
import { auto } from 'manate/react'

const SessionCounts = createContext(null)

// Observe tab membership outside the tree so opening a tab doesn't rebuild
// the filtered rows. Only the visible badges need to read the new counts.
export const BookmarkSessionCounts = auto(function BookmarkSessionCounts ({ children }) {
  const counts = new Map()
  for (const { from, srcId } of window.store.tabs) {
    if (from === 'bookmarks' && srcId != null) {
      counts.set(srcId, (counts.get(srcId) || 0) + 1)
    }
  }
  return <SessionCounts.Provider value={counts}>{children}</SessionCounts.Provider>
})

export default function BookmarkSessionCount ({ id }) {
  const count = useContext(SessionCounts)?.get(id)
  if (!count) return null
  const label = `${window.translate('sessions')}: ${count}`
  return (
    <span className='bookmark-session-count' title={label} role='img' aria-label={label}>
      {count}
    </span>
  )
}
