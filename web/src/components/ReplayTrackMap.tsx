import React, { useEffect, useMemo, useRef } from 'react'
import {
  teamColour,
  type CircuitOutline,
  type DriverPosition,
} from '../lib/api'
import { BracketPanel } from './ui/BracketPanel'
import { Badge, Skeleton } from './ui/Primitives'

interface CarInterpState {
  currX: number
  currY: number
  startX: number
  startY: number
  targetX: number
  targetY: number
  startMs: number
}

const INTERP_WINDOW_MS = 280

export function ReplayTrackMap({
  outline,
  loadingOutline,
  drivers,
  positionsAvailable,
  selectedDriverNum,
  isPlaying,
  onSelectDriver,
}: {
  outline: CircuitOutline | null
  loadingOutline: boolean
  drivers: DriverPosition[]
  positionsAvailable: boolean
  selectedDriverNum: number | null
  isPlaying: boolean
  onSelectDriver: (driverNumber: number) => void
}) {
  const pathD = useMemo(() => {
    if (!outline?.points || outline.points.length < 3) return ''
    return (
      outline.points
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ') + ' Z'
    )
  }, [outline])

  const vbWidth = outline?.view_box?.width ?? 1000
  const vbHeight = outline?.view_box?.height ?? 1000

  const gpsDrivers = useMemo(
    () =>
      drivers.filter(
        (d) =>
          d.view_x != null &&
          d.view_y != null &&
          Number.isFinite(d.view_x) &&
          Number.isFinite(d.view_y),
      ),
    [drivers],
  )

  const usingEstimated = (!positionsAvailable || gpsDrivers.length === 0) && (outline?.points?.length ?? 0) >= 4

  const plottedDrivers = useMemo(() => {
    if (!usingEstimated) return gpsDrivers
    const pts = outline?.points ?? []
    if (pts.length < 4 || drivers.length === 0) return []
    const total = Math.max(1, drivers.length)
    return [...drivers]
      .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
      .map((d, idx) => {
        const gapFrac =
          typeof d.gap_to_leader === 'number' && Number.isFinite(d.gap_to_leader)
            ? (d.gap_to_leader % 90) / 90
            : idx / total
        const normIdx = Math.floor(((1 - gapFrac + 1) % 1) * pts.length) % pts.length
        const pt = pts[normIdx]
        return { ...d, view_x: pt.x, view_y: pt.y }
      })
  }, [usingEstimated, gpsDrivers, outline, drivers])

  const orderedDrivers = useMemo(() => {
    return [...plottedDrivers].sort((a, b) => {
      if (a.driver_number === selectedDriverNum) return 1
      if (b.driver_number === selectedDriverNum) return -1
      return (b.position ?? 99) - (a.position ?? 99)
    })
  }, [plottedDrivers, selectedDriverNum])

  const carGroupRefs = useRef<Map<number, SVGGElement>>(new Map())
  const interpRef = useRef<Map<number, CarInterpState>>(new Map())
  const lastCircuitRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (lastCircuitRef.current !== outline?.circuit) {
      lastCircuitRef.current = outline?.circuit
      interpRef.current.clear()
    }
  }, [outline?.circuit])

  useEffect(() => {
    const now = performance.now()
    const jumpThreshold = vbWidth * 0.18
    const nextKeys = new Set<number>()

    for (const drv of plottedDrivers) {
      const tx = drv.view_x as number
      const ty = drv.view_y as number
      nextKeys.add(drv.driver_number)
      const prev = interpRef.current.get(drv.driver_number)
      if (!prev || !isPlaying || Math.hypot(tx - prev.currX, ty - prev.currY) > jumpThreshold) {
        interpRef.current.set(drv.driver_number, {
          currX: tx,
          currY: ty,
          startX: tx,
          startY: ty,
          targetX: tx,
          targetY: ty,
          startMs: now,
        })
        const g = carGroupRefs.current.get(drv.driver_number)
        if (g) g.setAttribute('transform', `translate(${tx.toFixed(2)}, ${ty.toFixed(2)})`)
      } else {
        interpRef.current.set(drv.driver_number, {
          currX: prev.currX,
          currY: prev.currY,
          startX: prev.currX,
          startY: prev.currY,
          targetX: tx,
          targetY: ty,
          startMs: now,
        })
      }
    }

    for (const key of interpRef.current.keys()) {
      if (!nextKeys.has(key)) {
        interpRef.current.delete(key)
      }
    }
  }, [plottedDrivers, vbWidth, isPlaying])

  useEffect(() => {
    if (!isPlaying) return
    let rafId = 0
    const step = (now: number) => {
      for (const [dn, st] of interpRef.current.entries()) {
        const t = Math.min(1, Math.max(0, (now - st.startMs) / INTERP_WINDOW_MS))
        const x = st.startX + (st.targetX - st.startX) * t
        const y = st.startY + (st.targetY - st.startY) * t
        st.currX = x
        st.currY = y
        const g = carGroupRefs.current.get(dn)
        if (g) {
          g.setAttribute('transform', `translate(${x.toFixed(2)}, ${y.toFixed(2)})`)
        }
      }
      rafId = window.requestAnimationFrame(step)
    }
    rafId = window.requestAnimationFrame(step)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [isPlaying])

  return (
    <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            LIVE TRACK MAP
          </h2>
          <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">
            {outline ? `${outline.circuit} (${outline.year})` : 'CIRCUIT TELEMETRY'} · CLICK ANY CAR TO FOCUS
          </p>
        </div>
        <div className="flex items-center gap-2">
          {usingEstimated ? (
            <Badge variant="warning">ESTIMATED</Badge>
          ) : positionsAvailable && gpsDrivers.length > 0 ? (
            <Badge variant="success">GPS LIVE</Badge>
          ) : (
            <Badge variant="warning">NO GPS POSITIONS</Badge>
          )}
          {outline && <Badge variant="accent">{plottedDrivers.length} TRACKED</Badge>}
        </div>
      </div>

      {loadingOutline ? (
        <Skeleton className="h-[420px]" />
      ) : !outline || !pathD ? (
        <div className="h-[420px] border border-[var(--border-on-dark)] bg-[var(--surface-dark)] flex items-center justify-center p-6 text-center">
          <div className="space-y-1.5 max-w-sm">
            <p className="font-display text-lg uppercase text-[var(--foreground-on-dark)]">TRACK OUTLINE UNAVAILABLE</p>
            <p className="text-xs text-[var(--foreground-on-dark-muted)]">
              No projected GPS circuit geometry was found for this replay session.
            </p>
          </div>
        </div>
      ) : (
        <div className="relative border border-[var(--border-on-dark)] bg-[var(--surface-dark)] p-3">
          {usingEstimated && (
            <div className="mb-2 border-l-2 border-amber-400 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              GPS coordinates unavailable at this timestamp; showing estimated lap/gap positions.
            </div>
          )}

          <svg
            viewBox={`0 0 ${vbWidth} ${vbHeight}`}
            role="img"
            aria-label={`${outline.circuit} live track positions`}
            className="w-full h-[380px] sm:h-[420px] select-none"
          >
            {/* Outer subtle glow / kerbs */}
            <path
              d={pathD}
              fill="none"
              stroke="#1f2937"
              strokeWidth={Math.max(12, vbWidth * 0.018)}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {/* Main track asphalt */}
            <path
              d={pathD}
              fill="none"
              stroke="#475569"
              strokeWidth={Math.max(6, vbWidth * 0.009)}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {/* Center racing line */}
            <path
              d={pathD}
              fill="none"
              stroke="var(--accent)"
              strokeOpacity={0.28}
              strokeWidth={Math.max(1.5, vbWidth * 0.0022)}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Start / Finish marker */}
            {outline.start_finish && (
              <g>
                <circle
                  cx={outline.start_finish.x}
                  cy={outline.start_finish.y}
                  r={Math.max(6, vbWidth * 0.008)}
                  fill="var(--surface-black)"
                  stroke="var(--accent-badge)"
                  strokeWidth={Math.max(2, vbWidth * 0.003)}
                />
                <text
                  x={outline.start_finish.x}
                  y={outline.start_finish.y - Math.max(10, vbWidth * 0.014)}
                  textAnchor="middle"
                  fill="var(--accent-badge)"
                  fontSize={Math.max(11, vbWidth * 0.016)}
                  fontWeight="700"
                >
                  S/F
                </text>
              </g>
            )}

            {/* Car Dots (60fps interpolated via SVG transform) */}
            {orderedDrivers.map((drv) => {
              const st = interpRef.current.get(drv.driver_number)
              const cx = st ? st.currX : (drv.view_x as number)
              const cy = st ? st.currY : (drv.view_y as number)
              const isSelected = drv.driver_number === selectedDriverNum
              const colour = teamColour(drv.team_colour)
              const r = isSelected
                ? Math.max(8, vbWidth * 0.011)
                : Math.max(5.5, vbWidth * 0.0075)
              const labelSize = Math.max(10, vbWidth * 0.014)

              return (
                <g
                  key={drv.driver_number}
                  ref={(el) => {
                    if (el) {
                      carGroupRefs.current.set(drv.driver_number, el)
                    } else {
                      carGroupRefs.current.delete(drv.driver_number)
                    }
                  }}
                  transform={`translate(${cx.toFixed(2)}, ${cy.toFixed(2)})`}
                  onClick={() => onSelectDriver(drv.driver_number)}
                  className="cursor-pointer"
                >
                  {isSelected && (
                    <circle
                      cx={0}
                      cy={0}
                      r={r * 1.9}
                      fill="none"
                      stroke="var(--accent-badge)"
                      strokeWidth={Math.max(2, vbWidth * 0.003)}
                      strokeOpacity={0.9}
                    />
                  )}
                  <circle
                    cx={0}
                    cy={0}
                    r={r}
                    fill={colour}
                    stroke={isSelected ? 'var(--foreground-on-dark)' : 'var(--surface-black)'}
                    strokeWidth={Math.max(1.5, vbWidth * 0.0022)}
                  />
                  <text
                    x={r + Math.max(3, vbWidth * 0.004)}
                    y={labelSize * 0.35}
                    fill={isSelected ? 'var(--accent-badge)' : 'var(--foreground-on-dark)'}
                    fontSize={labelSize}
                    fontWeight={isSelected ? '700' : '600'}
                  >
                    {drv.code}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>
      )}
    </BracketPanel>
  )
}
