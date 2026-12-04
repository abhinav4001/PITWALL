import React, { useEffect, useRef } from 'react'

const LINE_SCALE = 3.8
const LINE_COUNT = 2.5
const WAVE_AMOUNT = 0.37
const WAVE_SPEED = 1.66

export function ContourBackdrop({
  tone = 'light',
  className = '',
}: {
  tone?: 'light' | 'dark'
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let visible = true
    let rafId = 0
    let startTime = performance.now()

    const resolveStrokeColor = () => {
      const styles = getComputedStyle(document.documentElement)
      const val = styles
        .getPropertyValue(tone === 'dark' ? '--contour-dark' : '--contour-light')
        .trim()
      return (
        val ||
        (tone === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(9, 10, 11, 0.08)')
      )
    }

    let strokeColor = resolveStrokeColor()

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.floor(rect.width * dpr))
      canvas.height = Math.max(1, Math.floor(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const field = (x: number, y: number, t: number) => {
      const nx = (x / 240) * LINE_SCALE * 0.25
      const ny = (y / 240) * LINE_SCALE * 0.25
      const wave =
        Math.sin(nx * 1.9 + t * WAVE_SPEED * 0.35) * WAVE_AMOUNT +
        Math.cos(ny * 2.1 - t * WAVE_SPEED * 0.28) * WAVE_AMOUNT
      return Math.sin(nx * 1.4 + ny * 1.1 + wave) + Math.cos(nx * 0.8 - ny * 1.5 + wave)
    }

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect()
      const w = rect.width
      const h = rect.height
      if (w <= 0 || h <= 0) return

      ctx.clearRect(0, 0, w, h)
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 1

      const t = reducedMotion ? 0 : (now - startTime) / 1000
      const step = 22
      const cols = Math.ceil(w / step) + 1
      const rows = Math.ceil(h / step) + 1

      const grid = new Float32Array(cols * rows)
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          grid[r * cols + c] = field(c * step, r * step, t)
        }
      }

      const levels = [-1.1, -0.45, 0.2, 0.85].slice(0, Math.ceil(LINE_COUNT) + 1)
      ctx.beginPath()

      for (const lvl of levels) {
        for (let r = 0; r < rows - 1; r += 1) {
          for (let c = 0; c < cols - 1; c += 1) {
            const i = r * cols + c
            const v0 = grid[i]
            const v1 = grid[i + 1]
            const v2 = grid[i + cols + 1]
            const v3 = grid[i + cols]

            const b0 = v0 > lvl ? 1 : 0
            const b1 = v1 > lvl ? 2 : 0
            const b2 = v2 > lvl ? 4 : 0
            const b3 = v3 > lvl ? 8 : 0
            const code = b0 | b1 | b2 | b3
            if (code === 0 || code === 15) continue

            const x0 = c * step
            const y0 = r * step
            const interp = (a: number, b: number) => {
              const d = b - a
              return Math.abs(d) < 1e-5 ? 0.5 : (lvl - a) / d
            }

            const top = { x: x0 + interp(v0, v1) * step, y: y0 }
            const right = { x: x0 + step, y: y0 + interp(v1, v2) * step }
            const bottom = { x: x0 + interp(v3, v2) * step, y: y0 + step }
            const left = { x: x0, y: y0 + interp(v0, v3) * step }

            const seg = (p: { x: number; y: number }, q: { x: number; y: number }) => {
              ctx.moveTo(p.x, p.y)
              ctx.lineTo(q.x, q.y)
            }

            switch (code) {
              case 1:
              case 14:
                seg(left, top)
                break
              case 2:
              case 13:
                seg(top, right)
                break
              case 3:
              case 12:
                seg(left, right)
                break
              case 4:
              case 11:
                seg(right, bottom)
                break
              case 5:
                seg(left, top)
                seg(right, bottom)
                break
              case 6:
              case 9:
                seg(top, bottom)
                break
              case 7:
              case 8:
                seg(left, bottom)
                break
              case 10:
                seg(top, right)
                seg(left, bottom)
                break
            }
          }
        }
      }
      ctx.stroke()
    }

    const tick = (now: number) => {
      if (visible) {
        draw(now)
      }
      if (!reducedMotion && visible) {
        rafId = requestAnimationFrame(tick)
      }
    }

    resize()
    draw(startTime)

    const ro = new ResizeObserver(() => {
      resize()
      draw(performance.now())
    })
    ro.observe(canvas)

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true
        if (visible && !reducedMotion) {
          cancelAnimationFrame(rafId)
          rafId = requestAnimationFrame(tick)
        }
      },
      { threshold: 0.01 },
    )
    io.observe(canvas)

    const observer = new MutationObserver(() => {
      strokeColor = resolveStrokeColor()
      draw(performance.now())
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    if (!reducedMotion) {
      rafId = requestAnimationFrame(tick)
    }

    return () => {
      cancelAnimationFrame(rafId)
      ro.disconnect()
      io.disconnect()
      observer.disconnect()
    }
  }, [tone])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`}
    />
  )
}
