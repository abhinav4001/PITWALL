import React, { useEffect, useRef } from 'react'

/**
 * Sticky Receding Stack wrapper: pins at top: 0 and, as the next section
 * scrolls over it, scales the inner wrapper toward 0.9 on desktop and
 * darkens up to 55% black (shade only on mobile).
 */
export function StickySection({
  children,
  zIndex,
  className = '',
}: {
  children: React.ReactNode
  zIndex: number
  className?: string
}) {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const shadeRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    const shade = shadeRef.current
    if (!outer || !inner || !shade) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return

    let rafId = 0
    const update = () => {
      const rect = outer.getBoundingClientRect()
      const vh = window.innerHeight || 800
      // Progress 0..1 once the bottom of this section starts leaving / next section covers
      const scrolledPast = Math.max(0, -rect.top)
      const progress = Math.min(1, scrolledPast / Math.max(1, vh * 0.9))

      const isDesktop = window.innerWidth >= 768
      const scale = isDesktop ? 1 - progress * 0.1 : 1
      inner.style.transform = `scale(${scale.toFixed(4)})`
      shade.style.opacity = (progress * 0.55).toFixed(3)
    }

    const onScroll = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  return (
    <section
      ref={outerRef}
      style={{ zIndex }}
      className={`sticky top-0 overflow-hidden ${className}`}
    >
      <div
        ref={innerRef}
        className="relative origin-top will-change-transform transition-none"
      >
        {children}
      </div>
      <div
        ref={shadeRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-black opacity-0"
      />
    </section>
  )
}
