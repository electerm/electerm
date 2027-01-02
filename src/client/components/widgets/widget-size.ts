/**
 * Total size of a widget's files for the online widgets list: whole KB below
 * 1 MB, then MB with one decimal. The unit is picked from the rounded KB
 * figure, so 1048064 bytes reads "1.0 MB" and not "1024 KB".
 */
export function formatWidgetSize (size: number) {
  if (!size || size < 1024) {
    return `${size} B`
  }
  const kb = (size / 1024).toFixed(0)
  if (Number(kb) < 1024) {
    return `${kb} KB`
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
