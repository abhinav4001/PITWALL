import React, { useEffect, useMemo, useRef, useState } from 'react'
import './ShinyText.css'

export interface ShinyTextProps {
  text?: string
  children?: React.ReactNode
  color?: string
  shineColor?: string
  peakColor?: string
  speed?: number
  delay?: number
  shineWidth?: number
  softness?: number
  bands?: number
  glow?: number
  direction?: 'left' | 'right'
  easing?: 'linear' | 'smooth'
  trigger?: 'loop' | 'hover' | 'inView' | 'view'
  disabled?: boolean
  className?: string
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2
}

export function ShinyText({
  text,
  children,
  color = 'var(--shiny-base, #0b131b)',
  shineColor = 'var(--shiny-highlight, #02d2e3)',
  peakColor,
  speed = 3,
  delay = 1.5,
  shineWidth = 25,
  softness = 0.88,
  bands = 1,
  glow = 0,
  direction = 'right',
  easing = 'smooth',
  trigger = 'loop',
  disabled = false,
  className = '',
}: ShinyTextProps) {
  const spanRef = useRef<HTMLSpanElement | null>(null)
  const isViewTrigger = trigger === 'view' || trigger === 'inView'
  const [inView, setInView] = useState(!isViewTrigger)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    const el = spanRef.current
    if (!el || !isViewTrigger || typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries.some((entry) => entry.isIntersecting))
      },
      { threshold: 0.1 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [isViewTrigger])

  useEffect(() => {
    const el = spanRef.current
    if (!el) return

    const startPos = direction === 'left' ? '100% 0' : '0% 0'

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (disabled || reducedMotion) {
      el.style.backgroundPosition = startPos
      return
    }

    const shouldRun =
      trigger === 'loop' ||
      (isViewTrigger && inView) ||
      (trigger === 'hover' && hovered)

    if (!shouldRun) {
      el.style.backgroundPosition = startPos
      return
    }

    let rafId = 0
    let timeoutId = 0
    let cancelled = false
    const durationMs = Math.max(0.2, speed) * 1000
    const delayMs = Math.max(0, delay) * 1000

    const runCycle = () => {
      if (cancelled) return
      const startTime = performance.now()

      const tick = (now: number) => {
        if (cancelled) return
        const raw = Math.min(1, (now - startTime) / durationMs)
        const eased = easing === 'smooth' ? easeInOutSine(raw) : raw
        const pos = direction === 'left' ? (1 - eased) * 100 : eased * 100
        el.style.backgroundPosition = `${pos.toFixed(2)}% 0`

        if (raw < 1) {
          rafId = requestAnimationFrame(tick)
        } else if (trigger === 'loop' || (isViewTrigger && inView) || (trigger === 'hover' && hovered)) {
          timeoutId = window.setTimeout(() => {
            el.style.backgroundPosition = startPos
            runCycle()
          }, delayMs)
        }
      }

      rafId = requestAnimationFrame(tick)
    }

    runCycle()

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      window.clearTimeout(timeoutId)
    }
  }, [disabled, speed, delay, direction, easing, trigger, isViewTrigger, inView, hovered])

  const backgroundImage = useMemo(() => {
    const bandCount = Math.max(1, Math.min(3, Math.round(bands)))
    const half = Math.max(2, Math.min(10, shineWidth * 0.22))
    const feather = Math.max(2, half * Math.max(0.1, Math.min(1.2, softness)))
    const start = Math.max(33, 50 - half - feather)
    const coreStart = Math.max(start + 1, 50 - half * 0.35)
    const coreEnd = Math.min(66, 50 + half * 0.35)
    const end = Math.min(67, 50 + half + feather)
    const peak = peakColor ?? shineColor
    if (bandCount === 1) {
      return `linear-gradient(120deg, ${color} ${start}%, ${shineColor} ${coreStart}%, ${peak} 50%, ${shineColor} ${coreEnd}%, ${color} ${end}%)`
    }
    return `linear-gradient(120deg, ${color} ${start}%, ${shineColor} ${coreStart}%, ${color} 50%, ${shineColor} ${coreEnd}%, ${color} ${end}%)`
  }, [color, shineColor, peakColor, shineWidth, softness, bands])

  const glowStyle = useMemo(
    () =>
      ({
        '--shiny-base-color': color,
        '--shiny-glow-color':
          glow > 0 ? `color-mix(in srgb, ${shineColor} ${Math.round(glow * 100)}%, transparent)` : 'transparent',
        backgroundImage,
        backgroundSize: '320% 100%',
        backgroundPosition: '0% 0',
      }) as React.CSSProperties,
    [color, shineColor, glow, backgroundImage],
  )

  return (
    <span
      ref={spanRef}
      style={glowStyle}
      onMouseEnter={trigger === 'hover' ? () => setHovered(true) : undefined}
      onMouseLeave={trigger === 'hover' ? () => setHovered(false) : undefined}
      className={`shiny-text ${glow > 0 ? 'shiny-text--glow' : ''} ${className}`}
    >
      {text ?? children}
    </span>
  )
}
