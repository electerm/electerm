import { useEffect, useRef } from 'react'

interface Props {
  matches: readonly number[]
  totalLines: number
  matchIndex: number
  height: number
}

export default function SearchResultBar ({
  matches,
  totalLines,
  matchIndex
}: Props) {
  const canvasRef = useRef<globalThis.HTMLCanvasElement>(null)
  const drawSearchResults = () => {
    const canvas = canvasRef.current
    if (!canvas?.parentElement) return

    const container = canvas.parentElement
    const containerHeight = container.clientHeight
    const dpr = window.devicePixelRatio || 1

    // Set both canvas dimensions and style
    canvas.height = containerHeight * dpr
    canvas.width = 16 * dpr

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // Scale the context to account for the pixel ratio
    ctx.scale(dpr, dpr)

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    matches.forEach((match, index) => {
      const y = (match / totalLines) * containerHeight
      ctx.fillStyle = index === matchIndex ? '#f34309' : '#f3c409'
      ctx.fillRect(0, y, 16, 2)
    })
  }

  useEffect(() => {
    drawSearchResults()
  }, [matches, totalLines, matchIndex])

  if (!matches.length) {
    return null
  }

  return (
    <canvas
      ref={canvasRef}
      className='term-search-bar'
    />
  )
}
