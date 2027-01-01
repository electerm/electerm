import type { OpenDialogOptions, SaveDialogOptions } from '../types/platform'

export function hasOpenDialog () {
  return Boolean(window.api?.openDialog)
}

// Callers select a host with dialog support before invoking these methods.
// Desktop returns paths. The web upload picker can return the file itself.
export function openDialog (options: OpenDialogOptions) {
  return window.api!.openDialog!(options)
}

export function saveDialog (options: SaveDialogOptions) {
  return window.api!.saveDialog!(options)
}
