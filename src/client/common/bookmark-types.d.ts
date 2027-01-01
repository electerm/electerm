// Legacy profile IDs may be numeric. A string with the same digits is a different ID.
export type DataId = string | number

export interface Identified {
  id: DataId
}

export interface BookmarkGroup extends Identified {
  title?: string
  bookmarkIds?: readonly DataId[] | null
  bookmarkGroupIds?: readonly DataId[] | null
}
