function sameHost (a, b) {
  return a.host && b.host && String(a.host).trim().toLowerCase() === String(b.host).trim().toLowerCase() &&
    Number(a.port || 22) === Number(b.port || 22)
}

// Connection history omits srcId. Never guess between accounts or bookmarks
// sharing an endpoint, and never infer identity from a password.
function currentBookmark (bookmarks, connection, resolve) {
  const direct = connection.srcId && bookmarks.find(b => b.id === connection.srcId)
  if (direct) {
    const account = resolve(direct)
    // A bookmark may have been edited since this session was opened.
    if ((!connection.host || sameHost(account, connection)) &&
      (!connection.username || !account.username || connection.username === account.username)) return account
  }
  if (!connection.host || !connection.username) return
  const matches = bookmarks.filter(b => b.id && (!b.type || ['ssh', 'remote'].includes(b.type)) &&
    sameHost(b, connection)).map(b => resolve(b)).filter(b => b.username === connection.username)
  if (matches.length === 1) return matches[0]
}

function option (b, current) {
  const address = [b.host, b.port].filter(Boolean).join(':')
  return {
    id: 'PW:' + b.id,
    bookmarkId: b.id,
    type: 'PW',
    current,
    title: b.title,
    icon: b.icon,
    color: b.color,
    hint: [b.username, address].filter(Boolean).join('@')
  }
}

export function passwordSuggestions (bookmarks = [], connection = {}, resolve = b => b, remembered = false) {
  if (typeof connection === 'string') connection = { srcId: connection }
  const current = currentBookmark(bookmarks, connection, resolve)
  const items = []
  if (current?.password) {
    items.push(option(current, true))
  } else if (connection.host) {
    // Identify even a key-only session, without offering another account's password.
    items.push({
      ...option({ ...current, host: connection.host, port: connection.port, username: connection.username || current?.username }, true),
      id: 'current-session',
      bookmarkId: undefined,
      disabled: !remembered,
      remembered
    })
  }
  for (const b of bookmarks) {
    if (b.password && b.id && b.id !== current?.id) items.push(option(b, false))
  }
  return items
}

// Fetch secrets only at selection time. Suggestion rows contain display data only.
export function selectedPassword (store, item) {
  if (!item?.bookmarkId) return ''
  const bookmark = store.bookmarks.find(b => b.id === item.bookmarkId)
  if (!bookmark) return ''
  return (item.current ? store.applyProfile(bookmark) : bookmark).password || ''
}
