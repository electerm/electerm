export function passwordSuggestions (bookmarks = [], srcId) {
  const items = []
  for (const b of bookmarks) {
    if (!b.password || !b.id) continue
    const current = b.id === srcId
    const address = [b.host, b.port].filter(Boolean).join(':')
    const item = {
      id: 'PW:' + b.id,
      bookmarkId: b.id,
      type: 'PW',
      current,
      title: b.title,
      icon: b.icon,
      color: b.color,
      hint: [b.username, address].filter(Boolean).join('@')
    }
    if (current) items.unshift(item)
    else items.push(item)
  }
  return items
}
