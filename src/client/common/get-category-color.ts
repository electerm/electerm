/**
 * Defaults a new bookmark takes from the group it is filed under: the colour
 * (or a random one when the group has none) and the icon (or none).
 */

import { getRandomDefaultColor } from './rand-hex-color.ts'
import { normalizeIcon } from './icon-value.ts'
import type { DataId, Identified } from './bookmark-types'

interface Group extends Identified {
  color?: string
  icon?: unknown
}

export function getColorFromCategory (bookmarkGroups?: readonly (Group | string)[] | null, currentBookmarkGroupId?: DataId | null) {
  if (!currentBookmarkGroupId || !bookmarkGroups) {
    return getRandomDefaultColor()
  }

  const currentGroup = bookmarkGroups.find((group): group is Group =>
    typeof group !== 'string' && group.id === currentBookmarkGroupId)

  if (currentGroup && currentGroup.color) {
    return currentGroup.color
  }

  return getRandomDefaultColor()
}

/**
 * The group's icon, inherited by a new bookmark. No icon is a valid answer:
 * it means "show the colour".
 */
export function getIconFromCategory (bookmarkGroups?: readonly (Group | string)[] | null, currentBookmarkGroupId?: DataId | null) {
  if (!currentBookmarkGroupId || !bookmarkGroups) {
    return ''
  }
  const currentGroup = bookmarkGroups.find((group): group is Group =>
    typeof group !== 'string' && group.id === currentBookmarkGroupId)
  return normalizeIcon(currentGroup && currentGroup.icon)
}
