/**
 * animate text when text change
 */

import { useRef, useEffect, type ReactNode } from 'react'

interface AnimateTextProps {
  children: ReactNode
  className?: string
}

export default function AnimateText ({ children, className }: AnimateTextProps) {
  const textRef = useRef<globalThis.HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const dom = textRef.current
    if (!dom) return

    dom.className = className || 'animate-text-wrap'
    timerRef.current = setTimeout(() => {
      if (dom) {
        dom.className = className || 'animate-text-wrap'
      }
    }, 450)

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [className])

  return (
    <div className={className} ref={textRef}>
      {children}
    </div>
  )
}
