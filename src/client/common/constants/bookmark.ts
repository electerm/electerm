export const defaultBookmarkGroupId = 'default'
export const newBookmarkIdPrefix = 'new-bookmark'
export const maxBookmarkGroupTitleLength = 33
export const maxHistory = 50

// Legacy backups may use numeric IDs. Only draft IDs carry the prefix.
export const isNewBookmarkId = (id: unknown) => typeof id === 'string' && id.startsWith(newBookmarkIdPrefix)
