import React, { useEffect, useMemo, useRef, useState } from 'react'

/**
 * Interactive Circuit Trace Stage:
 * - Halftone dot grid + crawling dashed grid axes + pulsing hub ring
 * - Current/next circuit ribbon that animates a 6-second clockwise hot lap
 *   on scroll-in (cyan additive glow + white hot tip), cooling to a closed lap
 * - Cursor reticle interaction on hover
 */
export function CircuitTraceStage({
  svgPath,
  outlinePoints,
  circuitName,
}: {
  svgPath: string
  outlinePoints: { x: number; y: number }[] | null
  circuitName: string
}) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const pathRef = useRef<SVGPathElement | null>(null)
  const [hotTip, setHotTip] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  })
  const [lapProgress, setLapProgress] = useState(0)
  const [reticle, setReticle] = useState<{ x: number; y: number } | null>(null)

  const resolvedPath = useMemo(() => {
    if (outlinePoints && outlinePoints.length >= 4) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const p of outlinePoints) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.y < minY) minY = p.y
        if (p.y > maxY) maxY = p.y
      }
      const w = Math.max(1, maxX - minX)
      const h = Math.max(1, maxY - minY)
      const pad = 80
      const scale = Math.min((1000 - pad * 2) / w, (1000 - pad * 2) / h)
      const ox = (1000 - w * scale) / 2
      const oy = (1000 - h * scale) / 2
      return (
        outlinePoints
          .map((p, i) => {
            const x = (ox + (p.x - minX) * scale).toFixed(1)
            const y = (oy + (p.y - minY) * scale).toFixed(1)
            return `${i === 0 ? 'M' : 'L'} ${x} ${y}`
          })
          .join(' ') + ' Z'
      )
    }
    return svgPath
  }, [outlinePoints, svgPath])

  useEffect(() => {
    const el = stageRef.current
    const pathEl = pathRef.current
    if (!el || !pathEl) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setLapProgress(1)
      return
    }

    let triggered = false
    let rafId = 0

    const runHotLap = () => {
      const totalLen = pathEl.getTotalLength()
      if (!totalLen) return
      const duration = 6000
      const start = performance.now()

      const step = (now: number) => {
        const raw = Math.min(1, (now - start) / duration)
        // Subtle speed modulation (slower in corners, faster on straights)
        const eased = raw + Math.sin(raw * Math.PI * 6) * 0.015 * (1 - raw)
        const clamped = Math.min(1, Math.max(0, eased))
        setLapProgress(clamped)

        const pt = pathEl.getPointAtLength(clamped * totalLen)
        setHotTip({ x: pt.x, y: pt.y, active: raw < 1 })

        if (raw < 1) {
          rafId = requestAnimationFrame(step)
        }
      }
      rafId = requestAnimationFrame(step)
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !triggered) {
          triggered = true
          runHotLap()
        }
      },
      { threshold: 0.25 },
    )
    io.observe(el)

    return () => {
      cancelAnimationFrame(rafId)
      io.disconnect()
    }
  }, [resolvedPath])

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setReticle({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    })
  }

  return (
    <div
      ref={stageRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setReticle(null)}
      className="relative w-full h-full min-h-[340px] sm:min-h-[420px] flex items-center justify-center overflow-hidden bg-[var(--surface-black)] border border-[var(--border-on-dark)]"
    >
      {/* Halftone dot grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage: 'radial-gradient(var(--border-on-dark) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      />

      {/* Crawling dashed grid axes */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1000 1000"
        className="pointer-events-none absolute inset-0 w-full h-full opacity-35"
      >
        <line
          x1="0"
          y1="500"
          x2="1000"
          y2="500"
          stroke="var(--accent-secondary)"
          strokeWidth="2"
          strokeDasharray="16 16"
        />
        <line
          x1="500"
          y1="0"
          x2="500"
          y2="1000"
          stroke="var(--accent-secondary)"
          strokeWidth="2"
          strokeDasharray="16 16"
        />
        <circle
          cx="500"
          cy="500"
          r="280"
          fill="none"
          stroke="var(--accent-muted)"
          strokeWidth="2.5"
          className="animate-pulse"
        />
      </svg>

      {/* Circuit Trace SVG */}
      <svg
        viewBox="0 0 1000 1000"
        role="img"
        aria-label={`${circuitName} hot-lap trace`}
        className="relative z-10 w-full max-w-[440px] h-auto px-6 py-4"
      >
        <defs>
          <filter id="pw-cyan-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Base dim track ribbon */}
        <path
          d={resolvedPath}
          fill="none"
          stroke="var(--border-on-dark)"
          strokeWidth="20"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Animated hot-lap accent ribbon */}
        <path
          ref={pathRef}
          d={resolvedPath}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="9"
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1"
          strokeDashoffset={1 - lapProgress}
          filter={hotTip.active ? 'url(#pw-cyan-glow)' : undefined}
        />

        {/* Hot-lap marker tip */}
        {hotTip.active && (
          <g>
            <circle cx={hotTip.x} cy={hotTip.y} r="18" fill="var(--accent-badge)" fillOpacity="0.35" />
            <circle cx={hotTip.x} cy={hotTip.y} r="8.5" fill="var(--foreground-on-dark)" />
          </g>
        )}
      </svg>

      {/* Cursor Reticle */}
      {reticle && (
        <div
          aria-hidden="true"
          style={{
            transform: `translate(${reticle.x - 16}px, ${reticle.y - 16}px)`,
          }}
          className="pointer-events-none absolute top-0 left-0 z-20 w-8 h-8 border border-[var(--accent)]/70 flex items-center justify-center"
        >
          <span className="w-1 h-1 bg-[var(--accent)]" />
        </div>
      )}
    </div>
  )
}
