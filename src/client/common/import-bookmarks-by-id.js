// Commit against the current order after preparing all incoming batches.
export function importBookmarksById (current, incoming, overwrite) {
  const bookmarks = [...current]
  const indices = new Map(bookmarks.map((bookmark, index) => [bookmark.id, index]))
  for (const bookmark of incoming) {
    const index = indices.get(bookmark.id)
    if (index === undefined) {
      indices.set(bookmark.id, bookmarks.length)
      bookmarks.push(bookmark)
    } else if (overwrite) {
      bookmarks[index] = bookmark
    }
  }
  return bookmarks
}
