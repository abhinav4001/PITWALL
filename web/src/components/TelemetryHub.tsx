import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  formatLapTime,
  isUnavailable,
  teamColour,
  type CarDataResponse,
  type CarDataSample,
  type TelemetryDriver,
  type TelemetryLap,
  type TelemetrySummaryResponse,
  type TelemetryWeekend,
} from '../lib/api'
import { useAuth } from '../lib/auth'
import { TyreStrategyPanel } from './TyreStrategyPanel'
import { BracketPanel } from './ui/BracketPanel'
import { ChamferButton } from './ui/ChamferButton'
import { Badge, EmptyState, ErrorState, Skeleton } from './ui/Primitives'

function sectorClass(status: 'purple' | 'green' | 'yellow' | null): string {
  if (status === 'purple') return 'text-fuchsia-400 light:text-fuchsia-700 font-semibold'
  if (status === 'green') return 'text-emerald-400 light:text-emerald-700 font-medium'
  if (status === 'yellow') return 'text-amber-300 light:text-amber-700'
  return 'text-[var(--pw-text-dim)]'
}

function buildPolyline(
  samples: CarDataSample[],
  maxT: number,
  yMin: number,
  yMax: number,
  accessor: (s: CarDataSample) => number,
  width = 800,
  height = 110,
): string {
  if (!samples.length || maxT <= 0) return ''
  const range = Math.max(1, yMax - yMin)
  return samples
    .map((s) => {
      const x = (Math.min(maxT, Math.max(0, s.t)) / maxT) * width
      const normY = (accessor(s) - yMin) / range
      const y = height - Math.min(1, Math.max(0, normY)) * (height - 12) - 6
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

function nearestSample(samples: CarDataSample[], t: number): CarDataSample | null {
  if (!samples.length) return null
  let best = samples[0]
  let bestDiff = Math.abs(samples[0].t - t)
  for (let i = 1; i < samples.length; i += 1) {
    const diff = Math.abs(samples[i].t - t)
    if (diff < bestDiff) {
      best = samples[i]
      bestDiff = diff
    }
  }
  return best
}

function TelemetryChannelChart({
  title,
  unit,
  yMin,
  yMax,
  s1,
  s2,
  color1,
  color2,
  label1,
  label2,
  maxT,
  hoverT,
  onHoverT,
  accessor,
  height = 110,
}: {
  title: string
  unit: string
  yMin: number
  yMax: number
  s1: CarDataSample[]
  s2: CarDataSample[]
  color1: string
  color2: string
  label1: string
  label2?: string
  maxT: number
  hoverT: number | null
  onHoverT: (t: number | null) => void
  accessor: (s: CarDataSample) => number
  height?: number
}) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const pts1 = useMemo(
    () => buildPolyline(s1, maxT, yMin, yMax, accessor, 800, height),
    [s1, maxT, yMin, yMax, accessor, height],
  )
  const pts2 = useMemo(
    () => buildPolyline(s2, maxT, yMin, yMax, accessor, 800, height),
    [s2, maxT, yMin, yMax, accessor, height],
  )

  const v1 = hoverT !== null ? nearestSample(s1, hoverT) : null
  const v2 = hoverT !== null ? nearestSample(s2, hoverT) : null
  const hoverX = hoverT !== null && maxT > 0 ? (hoverT / maxT) * 800 : null

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current || maxT <= 0) return
    const rect = svgRef.current.getBoundingClientRect()
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)))
    onHoverT(frac * maxT)
  }

  return (
    <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark)] p-3.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium uppercase tracking-[0.1em] text-[var(--foreground-on-dark)]">
          {title} <span className="text-[var(--foreground-on-dark-muted)]">({unit})</span>
        </span>
        <div className="flex items-center gap-3 tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: color1 }}>
            <span className="w-2 h-2" style={{ backgroundColor: color1 }} />
            {label1}: {v1 ? accessor(v1).toFixed(0) : '—'}
          </span>
          {label2 && s2.length > 0 && (
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: color2 }}>
              <span className="w-2 h-2" style={{ backgroundColor: color2 }} />
              {label2}: {v2 ? accessor(v2).toFixed(0) : '—'}
            </span>
          )}
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 800 ${height}`}
        preserveAspectRatio="none"
        onMouseMove={handleMove}
        onMouseLeave={() => onHoverT(null)}
        className="w-full cursor-crosshair select-none"
        style={{ height }}
      >
        <line x1="0" y1={height / 2} x2="800" y2={height / 2} stroke="var(--pw-border)" strokeDasharray="4 4" />
        {pts2 && (
          <polyline
            fill="none"
            stroke={color2}
            strokeWidth="2"
            strokeLinejoin="round"
            opacity="0.85"
            points={pts2}
          />
        )}
        {pts1 && (
          <polyline
            fill="none"
            stroke={color1}
            strokeWidth="2.2"
            strokeLinejoin="round"
            points={pts1}
          />
        )}
        {hoverX !== null && (
          <line
            x1={hoverX}
            y1="0"
            x2={hoverX}
            y2={height}
            stroke="var(--pw-text-muted)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}
      </svg>
    </div>
  )
}

function matchesFavDriver(fav: string | null | undefined, code: string, fullName: string): boolean {
  const f = fav?.trim().toLowerCase()
  if (!f) return false
  const c = code.trim().toLowerCase()
  const n = fullName.trim().toLowerCase()
  if (f === c || f === n) return true
  const last = f.split(/\s+/).pop() ?? ''
  return last.length >= 3 && n.includes(last)
}

export function TelemetryHub() {
  const { user, profile } = useAuth()
  const favoriteDriver = user ? profile?.favorite_driver : null
  const [year, setYear] = useState<number>(2026)
  const [years, setYears] = useState<number[]>([2026, 2025, 2024, 2023])
  const [weekends, setWeekends] = useState<TelemetryWeekend[]>([])
  const [selectedMeetingKey, setSelectedMeetingKey] = useState<number | null>(null)
  const [selectedSessionKey, setSelectedSessionKey] = useState<number | null>(null)
  const [summaryRetryNonce, setSummaryRetryNonce] = useState(0)

  const [summary, setSummary] = useState<TelemetrySummaryResponse | null>(null)
  const [driver1Num, setDriver1Num] = useState<number | null>(null)
  const [driver2Num, setDriver2Num] = useState<number | null>(null)
  const [lap1Num, setLap1Num] = useState<number | null>(null)
  const [lap2Num, setLap2Num] = useState<number | null>(null)

  const [carData1, setCarData1] = useState<CarDataResponse | null>(null)
  const [carData2, setCarData2] = useState<CarDataResponse | null>(null)
  const [loadingWeekends, setLoadingWeekends] = useState(true)
  const [loadingSummary, setLoadingSummary] = useState(false)
  const [loadingTelemetry, setLoadingTelemetry] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hoverT, setHoverT] = useState<number | null>(null)
  const [subTab, setSubTab] = useState<'telemetry' | 'strategy'>('telemetry')

  const loadWeekends = useCallback(async (targetYear: number) => {
    setLoadingWeekends(true)
    setError(null)
    const res = await api.telemetryWeekends(targetYear)
    if (isUnavailable(res)) {
      setError(res.reason)
      setLoadingWeekends(false)
      return
    }
    setYears(res.years)
    setWeekends(res.weekends)
    if (res.weekends.length > 0) {
      const firstWeekend = res.weekends[0]
      setSelectedMeetingKey(firstWeekend.meeting_key)
      const raceSession =
        firstWeekend.sessions.find((s) => s.session_type.toLowerCase() === 'race') ??
        firstWeekend.sessions[firstWeekend.sessions.length - 1]
      setSelectedSessionKey(raceSession ? raceSession.session_key : null)
    } else {
      setSelectedMeetingKey(null)
      setSelectedSessionKey(null)
    }
    setLoadingWeekends(false)
  }, [])

  useEffect(() => {
    loadWeekends(year)
  }, [year, loadWeekends])

  const activeWeekend = useMemo(
    () => weekends.find((w) => w.meeting_key === selectedMeetingKey) ?? weekends[0] ?? null,
    [weekends, selectedMeetingKey],
  )

  useEffect(() => {
    if (!selectedSessionKey) return
    let cancelled = false
    const run = async () => {
      setLoadingSummary(true)
      setCarData1(null)
      setCarData2(null)
      const res = await api.telemetrySessionSummary(selectedSessionKey)
      if (cancelled) return
      if (isUnavailable(res)) {
        setSummary(null)
        setError(res.reason)
        setLoadingSummary(false)
        return
      }
      setError(null)
      setSummary(res)
      const first = res.drivers[0]
      const second = res.drivers[1]
      if (first) {
        setDriver1Num(first.driver_number)
        setLap1Num(first.best_lap_obj?.lap_number ?? first.laps[0]?.lap_number ?? null)
      } else {
        setDriver1Num(null)
        setLap1Num(null)
      }
      if (second) {
        setDriver2Num(second.driver_number)
        setLap2Num(second.best_lap_obj?.lap_number ?? second.laps[0]?.lap_number ?? null)
      } else {
        setDriver2Num(null)
        setLap2Num(null)
      }
      setLoadingSummary(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [selectedSessionKey, summaryRetryNonce])

  const driver1: TelemetryDriver | null = useMemo(
    () => summary?.drivers.find((d) => d.driver_number === driver1Num) ?? null,
    [summary, driver1Num],
  )
  const driver2: TelemetryDriver | null = useMemo(
    () => summary?.drivers.find((d) => d.driver_number === driver2Num) ?? null,
    [summary, driver2Num],
  )
  const favDriverRow = useMemo(() => {
    if (!summary || !favoriteDriver) return null
    return (
      summary.drivers.find((d) => matchesFavDriver(favoriteDriver, d.code, d.full_name)) ?? null
    )
  }, [summary, favoriteDriver])

  const lap1: TelemetryLap | null = useMemo(
    () => driver1?.laps.find((l) => l.lap_number === lap1Num) ?? driver1?.best_lap_obj ?? null,
    [driver1, lap1Num],
  )
  const lap2: TelemetryLap | null = useMemo(
    () => driver2?.laps.find((l) => l.lap_number === lap2Num) ?? driver2?.best_lap_obj ?? null,
    [driver2, lap2Num],
  )

  useEffect(() => {
    if (!selectedSessionKey || !driver1 || !lap1?.date_start || !lap1?.date_end) {
      setCarData1(null)
      return
    }
    let cancelled = false
    const run = async () => {
      setLoadingTelemetry(true)
      const p1 = api.telemetryCarData(
        selectedSessionKey,
        driver1.driver_number,
        lap1.date_start!,
        lap1.date_end!,
      )
      const p2 =
        driver2 && lap2?.date_start && lap2?.date_end
          ? api.telemetryCarData(
              selectedSessionKey,
              driver2.driver_number,
              lap2.date_start,
              lap2.date_end,
            )
          : Promise.resolve(null)

      const [r1, r2] = await Promise.all([p1, p2])
      if (cancelled) return
      setCarData1(r1 && !isUnavailable(r1) ? r1 : null)
      setCarData2(r2 && !isUnavailable(r2) ? r2 : null)
      setLoadingTelemetry(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [selectedSessionKey, driver1, lap1, driver2, lap2])

  const s1 = carData1?.samples ?? []
  const s2 = carData2?.samples ?? []
  const maxT = useMemo(() => {
    const t1 = s1.length ? s1[s1.length - 1].t : 0
    const t2 = s2.length ? s2[s2.length - 1].t : 0
    return Math.max(t1, t2, 1)
  }, [s1, s2])

  const color1 = driver1 ? teamColour(driver1.team_colour) : '#E10600'
  const rawColor2 = driver2 ? teamColour(driver2.team_colour) : '#00D2BE'
  const color2 = rawColor2 === color1 ? '#38BDF8' : rawColor2
  const showDrs = Boolean(carData1?.has_drs || carData2?.has_drs)

  if (loadingWeekends) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    )
  }

  if (error && !summary && weekends.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <ErrorState
          title="Could not load GP sessions"
          reason={error}
          onRetry={() => loadWeekends(year)}
        />
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn bg-[var(--surface-black)] text-[var(--foreground-on-dark)]">
      {/* Header & Weekend/Session Selectors */}
      <BracketPanel variant="dark" className="p-5 sm:p-6 border border-[var(--border-on-dark)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[var(--accent)] mb-1">
              <span className="w-2 h-2 bg-[var(--accent-badge)]" aria-hidden="true" />
              <span>PITWALL TELEMETRY HUB</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
              GP SESSION REPLAY &amp; CAR TELEMETRY<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Season year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.08em] text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Grand Prix weekend"
              value={activeWeekend?.meeting_key ?? ''}
              onChange={(e) => {
                const mk = Number(e.target.value)
                setSelectedMeetingKey(mk)
                const wk = weekends.find((w) => w.meeting_key === mk)
                if (wk && wk.sessions.length > 0) {
                  const pref =
                    wk.sessions.find((s) => s.session_type.toLowerCase() === 'race') ??
                    wk.sessions[wk.sessions.length - 1]
                  setSelectedSessionKey(pref.session_key)
                }
              }}
              className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.06em] text-[var(--foreground-on-dark)] max-w-[280px] focus:border-[var(--accent)] focus:outline-none"
            >
              {weekends.map((w) => (
                <option key={w.meeting_key} value={w.meeting_key}>
                  {w.meeting_name} ({w.circuit_short_name})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Session Pills (FP1, FP2, FP3, SQ, Sprint, Qualifying, Race) */}
        {activeWeekend && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-[var(--border-on-dark)]">
            {activeWeekend.sessions.map((sess) => {
              const active = sess.session_key === selectedSessionKey
              return (
                <button
                  key={sess.session_key}
                  type="button"
                  onClick={() => setSelectedSessionKey(sess.session_key)}
                  className={`px-3 py-1.5 text-xs font-medium uppercase tracking-[0.1em] transition-colors cursor-pointer border ${
                    active
                      ? 'bg-[var(--accent)] text-[var(--accent-hover-text)] border-[var(--accent)]'
                      : 'bg-[var(--surface-dark-raised)] text-[var(--foreground-on-dark-muted)] border-[var(--border-on-dark)] hover:text-[var(--foreground-on-dark)] hover:border-[var(--accent)]/60'
                  }`}
                >
                  {sess.session_name}
                </button>
              )
            })}

            {summary?.weather && (
              <div className="ml-auto flex flex-wrap items-center gap-4 text-xs uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] tabular-nums">
                <span>AIR {summary.weather.air_temperature ?? '—'}°C</span>
                <span>TRACK {summary.weather.track_temperature ?? '—'}°C</span>
                <span>HUM {summary.weather.humidity ?? '—'}%</span>
                <span>WIND {summary.weather.wind_speed ?? '—'} M/S</span>
                {Boolean(summary.weather.rainfall) && <Badge variant="warning">WET</Badge>}
              </div>
            )}
          </div>
        )}

        <div className="pt-3 border-t border-[var(--border-on-dark)] flex flex-wrap items-center gap-2">
          <ChamferButton
            size="sm"
            variant={subTab === 'telemetry' ? 'solid' : 'hollow'}
            showArrow={false}
            onClick={() => setSubTab('telemetry')}
          >
            CAR TELEMETRY &amp; SECTORS
          </ChamferButton>
          <ChamferButton
            size="sm"
            variant={subTab === 'strategy' ? 'solid' : 'hollow'}
            showArrow={false}
            onClick={() => setSubTab('strategy')}
          >
            TYRE STRATEGY &amp; WEAR
          </ChamferButton>
        </div>
      </BracketPanel>

      {subTab === 'strategy' && selectedSessionKey ? (
        <TyreStrategyPanel sessionKey={selectedSessionKey} />
      ) : loadingSummary ? (
        <Skeleton className="h-96" />
      ) : error && !summary ? (
        <ErrorState
          title="Could not load session telemetry"
          reason={error}
          onRetry={() => setSummaryRetryNonce((n) => n + 1)}
        />
      ) : !summary ? (
        <EmptyState
          title="No session data available"
          description="Select a completed Grand Prix session above to inspect its classification and telemetry."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Telemetry Comparison Panel */}
          <div className="xl:col-span-7 space-y-4">
            <BracketPanel variant="dark" className="p-4 sm:p-5 border border-[var(--border-on-dark)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
                  TELEMETRY COMPARISON
                </h2>
                <div className="flex items-center gap-2.5">
                  {favDriverRow && (
                    <button
                      type="button"
                      onClick={() => {
                        setDriver1Num(favDriverRow.driver_number)
                        setLap1Num(
                          favDriverRow.best_lap_obj?.lap_number ??
                            favDriverRow.laps[0]?.lap_number ??
                            null,
                        )
                      }}
                      className={`px-2 py-0.5 border text-[10px] font-semibold uppercase tracking-[0.1em] cursor-pointer transition-colors ${
                        driver1Num === favDriverRow.driver_number
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-hover-text)]'
                          : 'border-[var(--accent)]/60 bg-[var(--accent)]/10 text-[var(--accent)] hover:bg-[var(--accent)]/20'
                      }`}
                    >
                      FAV · {favDriverRow.code}
                    </button>
                  )}
                  {hoverT !== null && (
                    <span className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--accent)] tabular-nums">
                      T = {hoverT.toFixed(2)}S
                    </span>
                  )}
                </div>
              </div>

              {/* Driver & Lap Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs uppercase tracking-[0.08em]">
                    <span className="font-medium text-[var(--foreground-on-dark)] flex items-center gap-1.5">
                      <span className="w-2 h-2" style={{ backgroundColor: color1 }} />
                      DRIVER 1
                    </span>
                    <span className="text-[var(--accent)] tabular-nums">
                      {formatLapTime(lap1?.lap_duration)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <select
                      aria-label="Driver 1"
                      value={driver1Num ?? ''}
                      onChange={(e) => {
                        const num = Number(e.target.value)
                        setDriver1Num(num)
                        const d = summary.drivers.find((x) => x.driver_number === num)
                        setLap1Num(d?.best_lap_obj?.lap_number ?? d?.laps[0]?.lap_number ?? null)
                      }}
                      className="flex-1 h-8 px-2 border border-[var(--border-on-dark)] bg-[var(--surface-dark)] text-xs text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      {summary.drivers.map((d) => (
                        <option key={d.driver_number} value={d.driver_number}>
                          #{d.driver_number} {d.code} ({d.team_name})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Driver 1 Lap"
                      value={lap1?.lap_number ?? ''}
                      onChange={(e) => setLap1Num(Number(e.target.value))}
                      className="w-24 h-8 px-2 border border-[var(--border-on-dark)] bg-[var(--surface-dark)] text-xs text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none tabular-nums"
                    >
                      {(driver1?.laps ?? []).map((l) => (
                        <option key={l.lap_number} value={l.lap_number}>
                          L{l.lap_number}
                        </option>
                      ))}
                    </select>
                  </div>
                  {lap1 && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1 text-[10px] uppercase tracking-[0.08em] tabular-nums">
                      <span className={sectorClass(lap1.s1_status)}>
                        S1 {lap1.s1 != null ? lap1.s1.toFixed(2) : '—'}
                      </span>
                      <span className={sectorClass(lap1.s2_status)}>
                        S2 {lap1.s2 != null ? lap1.s2.toFixed(2) : '—'}
                      </span>
                      <span className={sectorClass(lap1.s3_status)}>
                        S3 {lap1.s3 != null ? lap1.s3.toFixed(2) : '—'}
                      </span>
                      <span className="text-right text-[var(--accent)]">
                        {lap1.st_speed != null ? `${lap1.st_speed} km/h` : '—'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs uppercase tracking-[0.08em]">
                    <span className="font-medium text-[var(--foreground-on-dark)] flex items-center gap-1.5">
                      <span className="w-2 h-2" style={{ backgroundColor: color2 }} />
                      DRIVER 2 (COMPARE)
                    </span>
                    <span className="text-[var(--foreground-on-dark-muted)] tabular-nums">
                      {driver2 ? formatLapTime(lap2?.lap_duration) : 'NONE'}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <select
                      aria-label="Driver 2"
                      value={driver2Num ?? ''}
                      onChange={(e) => {
                        const val = e.target.value
                        if (!val) {
                          setDriver2Num(null)
                          setLap2Num(null)
                          return
                        }
                        const num = Number(val)
                        setDriver2Num(num)
                        const d = summary.drivers.find((x) => x.driver_number === num)
                        setLap2Num(d?.best_lap_obj?.lap_number ?? d?.laps[0]?.lap_number ?? null)
                      }}
                      className="flex-1 h-8 px-2 border border-[var(--border-on-dark)] bg-[var(--surface-dark)] text-xs text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">No comparison</option>
                      {summary.drivers.map((d) => (
                        <option key={d.driver_number} value={d.driver_number}>
                          #{d.driver_number} {d.code} ({d.team_name})
                        </option>
                      ))}
                    </select>
                    {driver2 && (
                      <select
                        aria-label="Driver 2 Lap"
                        value={lap2?.lap_number ?? ''}
                        onChange={(e) => setLap2Num(Number(e.target.value))}
                        className="w-24 h-8 px-2 border border-[var(--border-on-dark)] bg-[var(--surface-dark)] text-xs text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none tabular-nums"
                      >
                        {driver2.laps.map((l) => (
                          <option key={l.lap_number} value={l.lap_number}>
                            L{l.lap_number}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  {driver2 && lap2 && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1 text-[10px] uppercase tracking-[0.08em] tabular-nums">
                      <span className={sectorClass(lap2.s1_status)}>
                        S1 {lap2.s1 != null ? lap2.s1.toFixed(2) : '—'}
                      </span>
                      <span className={sectorClass(lap2.s2_status)}>
                        S2 {lap2.s2 != null ? lap2.s2.toFixed(2) : '—'}
                      </span>
                      <span className={sectorClass(lap2.s3_status)}>
                        S3 {lap2.s3 != null ? lap2.s3.toFixed(2) : '—'}
                      </span>
                      <span className="text-right text-[var(--foreground-on-dark-muted)]">
                        {lap2.st_speed != null ? `${lap2.st_speed} km/h` : '—'}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {loadingTelemetry ? (
                <Skeleton className="h-72" />
              ) : s1.length === 0 ? (
                <EmptyState
                  title="No car telemetry for this lap"
                  description="OpenF1 did not publish high-frequency car_data for this lap window. Try selecting another lap."
                />
              ) : (
                <div className="space-y-3">
                  <TelemetryChannelChart
                    title="Speed"
                    unit="km/h"
                    yMin={0}
                    yMax={360}
                    s1={s1}
                    s2={s2}
                    color1={color1}
                    color2={color2}
                    label1={driver1?.code ?? 'D1'}
                    label2={driver2?.code}
                    maxT={maxT}
                    hoverT={hoverT}
                    onHoverT={setHoverT}
                    accessor={(s) => s.speed}
                    height={120}
                  />
                  <TelemetryChannelChart
                    title="Throttle"
                    unit="%"
                    yMin={0}
                    yMax={100}
                    s1={s1}
                    s2={s2}
                    color1={color1}
                    color2={color2}
                    label1={driver1?.code ?? 'D1'}
                    label2={driver2?.code}
                    maxT={maxT}
                    hoverT={hoverT}
                    onHoverT={setHoverT}
                    accessor={(s) => s.throttle}
                    height={90}
                  />
                  <TelemetryChannelChart
                    title="Brake"
                    unit="%"
                    yMin={0}
                    yMax={100}
                    s1={s1}
                    s2={s2}
                    color1={color1}
                    color2={color2}
                    label1={driver1?.code ?? 'D1'}
                    label2={driver2?.code}
                    maxT={maxT}
                    hoverT={hoverT}
                    onHoverT={setHoverT}
                    accessor={(s) => s.brake}
                    height={80}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TelemetryChannelChart
                      title="Engine RPM"
                      unit="rpm"
                      yMin={3000}
                      yMax={14000}
                      s1={s1}
                      s2={s2}
                      color1={color1}
                      color2={color2}
                      label1={driver1?.code ?? 'D1'}
                      label2={driver2?.code}
                      maxT={maxT}
                      hoverT={hoverT}
                      onHoverT={setHoverT}
                      accessor={(s) => s.rpm}
                      height={85}
                    />
                    <TelemetryChannelChart
                      title="Gear"
                      unit="1–8"
                      yMin={0}
                      yMax={8}
                      s1={s1}
                      s2={s2}
                      color1={color1}
                      color2={color2}
                      label1={driver1?.code ?? 'D1'}
                      label2={driver2?.code}
                      maxT={maxT}
                      hoverT={hoverT}
                      onHoverT={setHoverT}
                      accessor={(s) => s.gear}
                      height={85}
                    />
                  </div>
                  {showDrs && (
                    <TelemetryChannelChart
                      title="DRS"
                      unit="state"
                      yMin={0}
                      yMax={14}
                      s1={s1}
                      s2={s2}
                      color1={color1}
                      color2={color2}
                      label1={driver1?.code ?? 'D1'}
                      label2={driver2?.code}
                      maxT={maxT}
                      hoverT={hoverT}
                      onHoverT={setHoverT}
                      accessor={(s) => s.drs ?? 0}
                      height={65}
                    />
                  )}
                </div>
              )}
            </BracketPanel>
          </div>

          {/* Classification & Sector Times */}
          <BracketPanel variant="dark" className="xl:col-span-5 border border-[var(--border-on-dark)] overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[var(--border-on-dark)] flex items-center justify-between">
              <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
                CLASSIFICATION &amp; SECTORS
              </h2>
              <span className="text-xs uppercase tracking-[0.1em] text-[var(--accent)] tabular-nums">
                {summary.drivers.length} DRIVERS
              </span>
            </div>

            <div data-lenis-prevent className="overflow-auto overscroll-contain max-h-[680px]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[var(--surface-dark)] border-b border-[var(--border-on-dark)] text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)]">
                  <tr>
                    <th className="py-2.5 pl-3 pr-1.5">POS</th>
                    <th className="py-2.5 px-2">DRIVER</th>
                    <th className="py-2.5 px-1.5 text-right hidden md:table-cell">LAPS</th>
                    <th className="py-2.5 px-1.5 text-right hidden sm:table-cell">GAP</th>
                    <th className="py-2.5 px-1.5 text-right hidden lg:table-cell">INT</th>
                    <th className="py-2.5 px-2 text-right">BEST</th>
                    <th className="py-2.5 px-1.5 text-right">S1</th>
                    <th className="py-2.5 px-1.5 text-right">S2</th>
                    <th className="py-2.5 pl-1.5 pr-3 text-right">S3</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-on-dark)] text-xs">
                  {summary.drivers.map((d) => {
                    const isD1 = d.driver_number === driver1Num
                    const isD2 = d.driver_number === driver2Num
                    const best = d.best_lap_obj
                    const gapText =
                      d.position === 1
                        ? 'LEADER'
                        : typeof d.gap_to_leader === 'number'
                          ? `+${d.gap_to_leader.toFixed(3)}`
                          : d.gap_to_leader != null && String(d.gap_to_leader).trim() !== ''
                            ? String(d.gap_to_leader)
                            : '—'
                    const intText =
                      d.position === 1
                        ? '—'
                        : typeof d.interval === 'number'
                          ? `+${d.interval.toFixed(3)}`
                          : d.interval != null && String(d.interval).trim() !== ''
                            ? String(d.interval)
                            : '—'
                    return (
                      <tr
                        key={d.driver_number}
                        onClick={() => {
                          setDriver1Num(d.driver_number)
                          setLap1Num(best?.lap_number ?? d.laps[0]?.lap_number ?? null)
                        }}
                        className={`cursor-pointer transition-colors hover:bg-[var(--surface-dark-raised)]/70 ${
                          isD1 || isD2 ? 'bg-[var(--surface-dark-raised)]' : ''
                        }`}
                      >
                        <td className="py-2.5 pl-3 pr-1.5 font-display text-sm font-bold text-[var(--foreground-on-dark)] tabular-nums">
                          {String(d.position).padStart(2, '0')}
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-1 h-4 shrink-0"
                              style={{ backgroundColor: teamColour(d.team_colour) }}
                            />
                            <span className="font-medium text-[var(--foreground-on-dark)]">
                              {d.code}
                            </span>
                            {isD1 && (
                              <span className="px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-hover-text)] text-[10px] font-bold">
                                D1
                              </span>
                            )}
                            {isD2 && (
                              <span className="px-1.5 py-0.5 border border-[var(--accent-secondary)] text-[var(--accent-secondary)] text-[10px] font-bold">
                                D2
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-1.5 text-right text-[var(--foreground-on-dark-muted)] tabular-nums hidden md:table-cell">
                          {d.laps_completed ?? '—'}
                        </td>
                        <td className="py-2.5 px-1.5 text-right text-[var(--foreground-on-dark-muted)] tabular-nums hidden sm:table-cell">
                          {gapText}
                        </td>
                        <td className="py-2.5 px-1.5 text-right text-[var(--foreground-on-dark-muted)] tabular-nums hidden lg:table-cell">
                          {intText}
                        </td>
                        <td className="py-2.5 px-2 text-right font-medium text-[var(--foreground-on-dark)] tabular-nums">
                          {formatLapTime(d.best_lap_s)}
                        </td>
                        <td className={`py-2.5 px-1.5 text-right tabular-nums ${sectorClass(best?.s1_status ?? null)}`}>
                          {best?.s1 ? best.s1.toFixed(2) : '—'}
                        </td>
                        <td className={`py-2.5 px-1.5 text-right tabular-nums ${sectorClass(best?.s2_status ?? null)}`}>
                          {best?.s2 ? best.s2.toFixed(2) : '—'}
                        </td>
                        <td className={`py-2.5 pl-1.5 pr-3 text-right tabular-nums ${sectorClass(best?.s3_status ?? null)}`}>
                          {best?.s3 ? best.s3.toFixed(2) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </BracketPanel>
        </div>
      )}
    </div>
  )
}
