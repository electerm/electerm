export function hasOpenDialog () {
  return Boolean(window.api?.openDialog)
}

/**
 * Desktop returns paths. The web upload picker can return the file itself.
 * @param {object} options
 * @returns {Promise<string[] | { fileContent: string, fileName: string } | undefined>}
 */
export function openDialog (options) {
  return window.api.openDialog(options)
}

/**
 * @param {object} options
 * @returns {Promise<{ canceled: boolean, filePath: string }>}
 */
export function saveDialog (options) {
  return window.api.saveDialog(options)
}
