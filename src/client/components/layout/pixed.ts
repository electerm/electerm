// Convert pane dimensions without copying all preceding keys for each edge.
export default function pixed (style?: Record<string, number | string> | null) {
  const pixels: Record<string, string> = {}
  if (!style || typeof style !== 'object') return pixels
  for (const key of Object.keys(style)) {
    const value = style[key]
    pixels[key] = typeof value === 'string' && isNaN(Number(value)) ? value : value + 'px'
  }
  return pixels
}
