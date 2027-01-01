/**
 * safe parse json
 * @param defaultValue value returned when parse fails or str is empty/null.
 *                     Falls back to the original str when not provided.
 */
export default (str: string | null | undefined, defaultValue?: unknown): unknown => {
  const hasDefault = defaultValue !== undefined
  if (str === '' || str == null) {
    return hasDefault ? defaultValue : str
  }
  try {
    return JSON.parse(str)
  } catch (e) {
    console.error('JSON.parse fails', e instanceof Error ? e.stack : undefined)
    return hasDefault ? defaultValue : str
  }
}
