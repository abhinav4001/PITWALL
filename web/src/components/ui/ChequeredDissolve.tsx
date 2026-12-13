import React, { useEffect, useRef } from 'react'

const CELL = 24
const SOLID_UNTIL = 0.16
const ACCENT_SHARE = 0.06

function hash2d(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return n - Math.floor(n)
}

export function ChequeredDissolve({
  carry = 'light',
  className = '',
}: {
  carry?: 'light' | 'dark'
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const resolveColors = () => {
      const s = getComputedStyle(document.documentElement)
      const light = s.getPropertyValue('--background').trim() || '#f7fafb'
      const dark =
        s.getPropertyValue('--surface-band').trim() ||
        s.getPropertyValue('--surface-black').trim() ||
        '#090a0b'
      const accent = s.getPropertyValue('--accent').trim() || '#02d2e3'
      return {
        fillMain: carry === 'light' ? light : dark,
        fillNext: carry === 'light' ? dark : light,
        fillAccent: accent,
      }
    }

    let { fillMain, fillNext, fillAccent } = resolveColors()

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const w = rect.width
      const h = rect.height
      if (w <= 0 || h <= 0) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (
        canvas.width !== Math.floor(w * dpr) ||
        canvas.height !== Math.floor(h * dpr)
      ) {
        canvas.width = Math.floor(w * dpr)
        canvas.height = Math.floor(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Scroll progress 0..1 as seam crosses viewport
      const vh = window.innerHeight || 800
      const progress = Math.min(1, Math.max(0, 1 - rect.top / vh))

      ctx.fillStyle = fillMain
      ctx.fillRect(0, 0, w, h)

      const cols = Math.ceil(w / CELL)
      const rows = Math.ceil(h / CELL)

      for (let r = 0; r < rows; r += 1) {
        const rowNorm = r / Math.max(1, rows - 1)
        for (let c = 0; c < cols; c += 1) {
          if (rowNorm < SOLID_UNTIL) continue
          const threshold = (rowNorm - SOLID_UNTIL) / (1 - SOLID_UNTIL)
          const jitter = hash2d(c, r) * 0.45
          const reveal = progress * 1.15 + threshold * 0.65 - jitter
          if (reveal > 0.72) {
            ctx.fillStyle = hash2d(c + 19, r + 7) < ACCENT_SHARE ? fillAccent : fillNext
            ctx.fillRect(c * CELL, r * CELL, CELL, CELL)
          }
        }
      }
    }

    let rafId = 0
    const onScroll = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(draw)
    }

    const observer = new MutationObserver(() => {
      const next = resolveColors()
      fillMain = next.fillMain
      fillNext = next.fillNext
      fillAccent = next.fillAccent
      draw()
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    draw()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })

    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [carry])

  return (
    <div
      aria-hidden="true"
      className={`relative w-full h-[34svh] overflow-hidden select-none ${className}`}
    >
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  )
}
