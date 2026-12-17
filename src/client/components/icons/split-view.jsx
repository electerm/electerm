// Keep the terminal prompt upright when the panels trade sides.
export function SplitViewIcon ({ position, size = 50, remoteOnly }) {
  if (position === 'auto') {
    return (
      <svg aria-hidden='true' width='22' height='18' viewBox='0 0 22 18' fill='none' stroke='currentColor' strokeWidth='1.5'>
        <path d='M2 7V2h6m6 0h6v5m0 4v5h-6m-6 0H2v-5M8 13l3-8 3 8m-5-3h4' />
      </svg>
    )
  }
  const horizontal = position === 'left' || position === 'right'
  const reverse = position === 'right' || position === 'bottom'
  // Keep both symbols legible even at the 20/80 limits.
  const length = horizontal ? 22 : 18
  const terminal = Math.round((length - 2) * (0.5 + (size - 50) / 200))
  const split = reverse ? length - 1 - terminal : 1 + terminal
  const center = reverse ? length - 1 - terminal / 2 : 1 + terminal / 2
  const files = reverse ? 1 : split
  const extent = length - 2 - terminal
  return (
    <svg
      aria-hidden='true' width='22' height='18' viewBox='0 0 22 18' fill='none'
      stroke='currentColor' strokeWidth='1.4' strokeLinejoin='round' strokeLinecap='round'
      data-position={position}
    >
      <rect x='1' y='1' width='20' height='16' rx='2' />
      <rect
        x={horizontal ? files : 1} y={horizontal ? 1 : files}
        width={horizontal ? extent : 20} height={horizontal ? 16 : extent}
        fill='currentColor' opacity='.2' stroke='none'
      />
      <path d={horizontal ? `M${split} 1v16` : `M1 ${split}h20`} />
      <path d='M-2 -1.6L0 0l-2 1.6M1 1.6h1.3' transform={horizontal ? `translate(${center} 9)` : `translate(11 ${center})`} />
      {!remoteOnly && <path opacity='.7' d={horizontal ? `M${files + extent / 2} 1v16` : `M11 ${files}v${extent}`} />}
    </svg>
  )
}
