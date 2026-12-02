// Keep indices across import batches so repeated IDs within a file follow
// the same policy as bookmarks that were present before the import.
export function importBookmarksById (bookmarks, overwrite) {
  const indices = new Map(bookmarks.map((bookmark, index) => [bookmark.id, index]))
  return chunk => {
    for (const bookmark of chunk) {
      const index = indices.get(bookmark.id)
      if (index === undefined) {
        indices.set(bookmark.id, bookmarks.length)
        bookmarks.push(bookmark)
      } else if (overwrite) {
        bookmarks[index] = bookmark
      }
    }
  }
}
