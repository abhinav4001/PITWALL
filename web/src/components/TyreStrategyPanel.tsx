import React, { useEffect, useMemo, useState } from 'react'
import {
  api,
  formatLapTime,
  isUnavailable,
  teamColour,
  type SessionStrategyResponse,
  type StintInfo,
  type StrategyDriverRow,
} from '../lib/api'
import { BracketPanel } from './ui/BracketPanel'
import { Badge, EmptyState, ErrorState, Skeleton } from './ui/Primitives'

const COMPOUND_STYLE: Record<
  string,
  { label: string; short: string; bg: string; text: string; border: string }
> = {
  SOFT: {
    label: 'Soft',
    short: 'S',
    bg: '#E10600',
    text: '#FFFFFF',
    border: '#EF4444',
  },
  MEDIUM: {
    label: 'Medium',
    short: 'M',
    bg: '#F5D033',
    text: '#111827',
    border: '#EAB308',
  },
  HARD: {
    label: 'Hard',
    short: 'H',
    bg: '#F1F5F9',
    text: '#0F172A',
    border: '#CBD5E1',
  },
  INTERMEDIATE: {
    label: 'Intermediate',
    short: 'I',
    bg: '#22C55E',
    text: '#052E16',
    border: '#16A34A',
  },
  WET: {
    label: 'Wet',
    short: 'W',
    bg: '#3B82F6',
    text: '#FFFFFF',
    border: '#2563EB',
  },
  UNKNOWN: {
    label: 'Unknown',
    short: '?',
    bg: '#64748B',
    text: '#FFFFFF',
    border: '#475569',
  },
}

function getCompound(compound: string) {
  return COMPOUND_STYLE[compound.toUpperCase()] ?? COMPOUND_STYLE.UNKNOWN
}

function StintPaceChart({ stint, color }: { stint: StintInfo; color: string }) {
  const cleanLaps = useMemo(
    () => stint.laps.filter((l) => !l.is_pit_out_lap && l.lap_duration > 0),
    [stint],
  )
  if (cleanLaps.length < 2) {
    return (
      <p className="text-xs text-[var(--pw-text-muted)] py-4 text-center">
        Not enough clean laps in this stint to plot degradation.
      </p>
    )
  }

  const minD = Math.min(...cleanLaps.map((l) => l.lap_duration))
  const maxD = Math.max(...cleanLaps.map((l) => l.lap_duration))
  const span = Math.max(0.5, maxD - minD)
  const minLap = cleanLaps[0].lap_number
  const lapSpan = Math.max(1, cleanLaps[cleanLaps.length - 1].lap_number - minLap)

  const points = cleanLaps
    .map((l) => {
      const x = ((l.lap_number - minLap) / lapSpan) * 380 + 10
      const y = 100 - ((l.lap_duration - minD) / span) * 80 - 10
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-mono text-[var(--pw-text-muted)] tabular-nums">
        <span>Best: {formatLapTime(minD)}</span>
        <span>Slowest: {formatLapTime(maxD)}</span>
      </div>
      <svg viewBox="0 0 400 110" className="w-full h-28 rounded-lg bg-[var(--pw-surface-2)]/60 border border-[var(--pw-border)]">
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="2.2"
          strokeLinejoin="round"
          points={points}
        />
        {cleanLaps.map((l) => {
          const x = ((l.lap_number - minLap) / lapSpan) * 380 + 10
          const y = 100 - ((l.lap_duration - minD) / span) * 80 - 10
          return (
            <circle key={l.lap_number} cx={x} cy={y} r="3" fill={color}>
              <title>
                {`L${l.lap_number} · ${formatLapTime(l.lap_duration)} · Tyre Age ${l.tyre_age}L`}
              </title>
            </circle>
          )
        })}
      </svg>
    </div>
  )
}

export function TyreStrategyPanel({ sessionKey }: { sessionKey: number }) {
  const [data, setData] = useState<SessionStrategyResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<{
    driver: StrategyDriverRow
    stint: StintInfo
  } | null>(null)

  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      const res = await api.telemetrySessionStrategy(sessionKey)
      if (cancelled) return
      if (isUnavailable(res)) {
        setError(res.reason)
        setLoading(false)
        return
      }
      setData(res)
      const firstWithStints = res.drivers.find((d) => d.stints.length > 0)
      if (firstWithStints) {
        setSelected({ driver: firstWithStints, stint: firstWithStints.stints[0] })
      } else {
        setSelected(null)
      }
      setLoading(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [sessionKey, retryNonce])

  if (loading) {
    return <Skeleton className="h-96 rounded-xl" />
  }

  if (error) {
    return (
      <ErrorState
        title="Could not load tyre strategy"
        reason={error}
        onRetry={() => setRetryNonce((n) => n + 1)}
      />
    )
  }

  if (!data || data.drivers.length === 0) {
    return (
      <EmptyState
        title="No stint data available"
        description="OpenF1 did not publish tyre stint or pit stop data for this session."
      />
    )
  }

  const maxLap = Math.max(1, data.max_lap)

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Legend */}
      <BracketPanel variant="dark" className="p-4 sm:p-5 border border-[var(--border-on-dark)] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            TYRE STRATEGY &amp; STINT TIMELINE
          </h2>
          <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">
            SELECT ANY STINT TO INSPECT TYRE AGE, PIT LANE TIME &amp; DEGRADATION
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs uppercase tracking-[0.08em]">
          {(['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'] as const).map((key) => {
            const c = COMPOUND_STYLE[key]
            return (
              <span key={key} className="inline-flex items-center gap-1.5 text-[var(--foreground-on-dark-muted)]">
                <span
                  className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-bold border"
                  style={{ backgroundColor: c.bg, color: c.text, borderColor: c.border }}
                >
                  {c.short}
                </span>
                <span>{c.label}</span>
              </span>
            )
          })}
        </div>
      </BracketPanel>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Stint Timeline */}
        <BracketPanel variant="dark" className="xl:col-span-8 p-4 sm:p-5 border border-[var(--border-on-dark)] space-y-2.5 overflow-x-auto">
          <div className="min-w-[540px] space-y-2">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] pl-24 pb-1.5 border-b border-[var(--border-on-dark)] tabular-nums">
              <span>LAP 1</span>
              <span>LAP {Math.round(maxLap / 2)}</span>
              <span>LAP {maxLap}</span>
            </div>

            {data.drivers.map((drv) => {
              const drvColor = teamColour(drv.team_colour)
              return (
                <div key={drv.driver_number} className="flex items-center gap-3 py-1">
                  <div className="w-20 shrink-0 flex items-center gap-1.5 text-xs">
                    <span className="text-[#b6c1c8] w-6 tabular-nums">
                      P{String(drv.position).padStart(2, '0')}
                    </span>
                    <span
                      className="w-1 h-4 shrink-0"
                      style={{ backgroundColor: drvColor }}
                    />
                    <span className="font-medium text-white">
                      {drv.code}
                    </span>
                  </div>

                  <div className="relative flex-1 h-7 bg-[var(--surface-dark-raised)] border border-[var(--border-on-dark)] overflow-hidden flex">
                    {drv.stints.map((st) => {
                      const comp = getCompound(st.compound)
                      const leftPct = ((st.lap_start - 1) / maxLap) * 100
                      const widthPct = (st.total_laps / maxLap) * 100
                      const isSelected =
                        selected?.driver.driver_number === drv.driver_number &&
                        selected?.stint.stint_number === st.stint_number
                      return (
                        <button
                          key={st.stint_number}
                          type="button"
                          onClick={() => setSelected({ driver: drv, stint: st })}
                          title={`${drv.code} Stint ${st.stint_number}: ${comp.label} (${st.total_laps} laps, ${st.is_fresh ? 'Fresh' : `Scrubbed +${st.tyre_age_at_start}L`})`}
                          style={{
                            left: `${leftPct}%`,
                            width: `${Math.max(2, widthPct)}%`,
                            backgroundColor: comp.bg,
                            color: comp.text,
                          }}
                          className={`absolute top-0.5 bottom-0.5 px-1.5 flex items-center justify-between text-[11px] font-semibold cursor-pointer transition-opacity hover:opacity-95 ${
                            isSelected ? 'ring-2 ring-[var(--accent)] z-10' : 'opacity-90'
                          }`}
                        >
                          <span className="truncate tabular-nums">
                            {comp.short} {st.total_laps}L
                          </span>
                          {!st.is_fresh && (
                            <span className="text-[9px] opacity-80 hidden sm:inline tabular-nums">
                              +{st.tyre_age_at_start}
                            </span>
                          )}
                        </button>
                      )
                    })}

                    {/* Pit Stop Markers */}
                    {drv.pit_stops.map((pit, idx) => {
                      const pct = (pit.lap_number / maxLap) * 100
                      return (
                        <div
                          key={`pit-${drv.driver_number}-${pit.lap_number}-${idx}`}
                          title={`Pit Lap ${pit.lap_number}${pit.stop_duration != null ? ` · Stop ${pit.stop_duration.toFixed(1)}s` : ''}${pit.pit_duration != null ? ` · Lane ${pit.pit_duration.toFixed(1)}s` : ''}`}
                          style={{ left: `${pct}%` }}
                          className="absolute top-0 bottom-0 w-0.5 bg-white/85 z-20 pointer-events-none"
                        />
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </BracketPanel>

        {/* Interactive Stint Inspector */}
        <BracketPanel variant="dark" className="xl:col-span-4 p-5 border border-[var(--border-on-dark)] space-y-4">
          {selected ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-display text-xl font-bold uppercase text-[var(--foreground-on-dark)]">
                      {selected.driver.full_name}
                    </span>
                    <Badge variant="accent">STINT {selected.stint.stint_number}</Badge>
                  </div>
                  <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--foreground-on-dark-muted)] mt-0.5 tabular-nums">
                    {selected.driver.team_name} · LAPS {selected.stint.lap_start}–{selected.stint.lap_end}
                  </p>
                </div>
                <span
                  className="w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold border shrink-0"
                  style={{
                    backgroundColor: getCompound(selected.stint.compound).bg,
                    color: getCompound(selected.stint.compound).text,
                    borderColor: getCompound(selected.stint.compound).border,
                  }}
                >
                  {getCompound(selected.stint.compound).short}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">CONDITION</dt>
                  <dd className="font-medium text-[var(--foreground-on-dark)] mt-0.5 tabular-nums">
                    {selected.stint.is_fresh
                      ? 'FRESH (0L)'
                      : `SCRUBBED (${selected.stint.tyre_age_at_start}L)`}
                  </dd>
                </div>
                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">LENGTH</dt>
                  <dd className="font-medium text-[var(--foreground-on-dark)] mt-0.5 tabular-nums">
                    {selected.stint.total_laps} LAPS
                  </dd>
                </div>
                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">AVG / BEST PACE</dt>
                  <dd className="font-medium text-[var(--accent)] mt-0.5 tabular-nums">
                    {formatLapTime(selected.stint.avg_pace_s)}
                    {selected.stint.best_pace_s != null && (
                      <span className="text-[11px] text-[var(--foreground-on-dark-muted)] ml-1.5">
                        ({formatLapTime(selected.stint.best_pace_s)})
                      </span>
                    )}
                  </dd>
                </div>
                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">EST. DEG</dt>
                  <dd className="font-medium text-[var(--foreground-on-dark)] mt-0.5 tabular-nums">
                    {selected.stint.deg_s_per_lap !== null
                      ? `${selected.stint.deg_s_per_lap > 0 ? '+' : ''}${selected.stint.deg_s_per_lap.toFixed(3)} s/lap`
                      : '—'}
                  </dd>
                </div>
              </dl>

              {selected.driver.pit_stops.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-[var(--border-on-dark)]">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">PIT STOPS</p>
                  <div className="flex flex-wrap gap-2">
                    {selected.driver.pit_stops.map((pit, idx) => (
                      <Badge key={`pit-badge-${selected.driver.driver_number}-${pit.lap_number}-${idx}`} variant="neutral">
                        L{pit.lap_number}
                        {pit.stop_duration != null ? ` · Stop ${pit.stop_duration.toFixed(1)}s` : ''}
                        {pit.pit_duration != null ? ` · Lane ${pit.pit_duration.toFixed(1)}s` : ''}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-[var(--border-on-dark)]">
                <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)] mb-2">
                  STINT LAP PACE PROGRESSION
                </p>
                <StintPaceChart
                  stint={selected.stint}
                  color={getCompound(selected.stint.compound).bg === '#F1F5F9' ? 'var(--accent)' : getCompound(selected.stint.compound).bg}
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--foreground-on-dark-muted)]">
              Select a stint from the timeline to view its breakdown.
            </p>
          )}
        </BracketPanel>
      </div>
    </div>
  )
}
