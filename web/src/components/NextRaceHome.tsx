import React, { useEffect, useMemo, useState } from 'react'
import {
  api,
  isUnavailable,
  type ChampionshipHubResponse,
  type PaddockBriefResponse,
  type RaceWeekCurrentResponse,
  type WeekendResultsResponse,
} from '../lib/api'
import { CircuitTraceStage } from './CircuitTraceStage'
import { EditorialFooter } from './EditorialFooter'
import { HeroCircuit3D } from './HeroCircuit3D'
import type { AppView } from './Masthead'
import { ShinyText } from './ShinyText'
import { BracketPanel } from './ui/BracketPanel'
import { ChamferButton } from './ui/ChamferButton'
import { ChequeredDissolve } from './ui/ChequeredDissolve'
import { ContourBackdrop } from './ui/ContourBackdrop'
import { ErrorState, Skeleton } from './ui/Primitives'
import { StickySection } from './ui/StickySection'

interface CountdownParts {
  days: number
  hours: number
  minutes: number
  seconds: number
  expired: boolean
}

function computeCountdown(targetIso: string | null | undefined, nowMs: number): CountdownParts {
  if (!targetIso) return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true }
  const targetMs = Date.parse(targetIso)
  if (!Number.isFinite(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true }
  }
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000))
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true }
  return {
    days: Math.floor(diff / 86400),
    hours: Math.floor((diff % 86400) / 3600),
    minutes: Math.floor((diff % 3600) / 60),
    seconds: diff % 60,
    expired: false,
  }
}

function formatLocalSession(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: 'TBD', time: '—' }
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return { date: 'TBD', time: '—' }
  return {
    date: new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(d),
    time: new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(d),
  }
}

function RaceCountdown({
  targetIso,
  status,
}: {
  targetIso: string | null
  status?: string
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const countdown = useMemo(() => computeCountdown(targetIso, nowMs), [targetIso, nowMs])

  if (status === 'off_season') {
    return (
      <div className="text-center">
        <span className="font-display text-3xl font-bold uppercase tracking-tight text-[#090a0b]">
          OFF-SEASON
        </span>
      </div>
    )
  }

  if (countdown.expired) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-[#090a0b] text-[#02d2e3] text-xs font-medium uppercase tracking-[0.14em]">
        <span className="w-2 h-2 rounded-full bg-[#02d2e3] animate-pulse" />
        <span>SESSION UNDERWAY</span>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-4 gap-3 text-center">
      {[
        { label: 'DAYS', val: countdown.days },
        { label: 'HRS', val: countdown.hours },
        { label: 'MIN', val: countdown.minutes },
        { label: 'SEC', val: countdown.seconds },
      ].map((u) => (
        <div key={u.label} className="px-2">
          <div className="font-display text-4xl sm:text-5xl font-bold leading-[0.82] tracking-[-0.06em] text-[#090a0b] tabular-nums">
            {String(u.val).padStart(2, '0')}
          </div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[rgb(9_10_11/0.45)] mt-2">
            {u.label}
          </div>
        </div>
      ))}
    </div>
  )
}

export function NextRaceHome({ onNavigate }: { onNavigate: (view: AppView) => void }) {
  const [nextRace, setNextRace] = useState<RaceWeekCurrentResponse | null>(null)
  const [hub, setHub] = useState<ChampionshipHubResponse | null>(null)
  const [paddock, setPaddock] = useState<PaddockBriefResponse | null>(null)
  const [weekendResults, setWeekendResults] = useState<WeekendResultsResponse | null>(null)
  const [loadingWeekend, setLoadingWeekend] = useState(false)
  const [paddockTab, setPaddockTab] = useState<'race' | 'qualifying' | 'sprint'>('race')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const loadAll = () => setRetryNonce((n) => n + 1)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      const [rw, ch, pb] = await Promise.all([
        api.raceWeekCurrent(),
        api.championshipHub(),
        api.paddockBrief(),
      ])
      if (cancelled) return
      if (isUnavailable(rw)) {
        setError(rw.reason)
        setLoading(false)
        return
      }
      setNextRace(rw)
      if (!isUnavailable(ch)) setHub(ch)
      if (!isUnavailable(pb)) setPaddock(pb)
      setLoading(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [retryNonce])

  const targetIso =
    nextRace?.status === 'off_season'
      ? null
      : (nextRace?.next_session?.date_start ?? nextRace?.date_start ?? null)

  if (error && !nextRace) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <ErrorState
          title="Could not load next race schedule"
          reason={error}
          onRetry={loadAll}
        />
      </div>
    )
  }

  const p1Driver = hub?.drivers?.[0]
  const p2Driver = hub?.drivers?.[1]
  const p1Constructor = hub?.constructors?.[0]
  const isDriverClinched = Boolean(p1Driver?.is_champion || p1Driver?.title_status === 'clinched')
  const isConstructorClinched = Boolean(
    p1Constructor?.is_champion || p1Constructor?.title_status === 'clinched',
  )
  const pointsGap = p1Driver && p2Driver ? p1Driver.points - p2Driver.points : 0
  const nextSessLocal = formatLocalSession(
    nextRace?.next_session?.date_start ?? nextRace?.date_start,
  )
  const latestGp = paddock?.latest_completed_gp
  const strip = paddock?.calendar_strip ?? []

  useEffect(() => {
    if (!latestGp?.season || !latestGp?.round) {
      setWeekendResults(null)
      return
    }
    let cancelled = false
    const run = async () => {
      setLoadingWeekend(true)
      const res = await api.weekendResults(latestGp.season, latestGp.round)
      if (cancelled) return
      if (!isUnavailable(res)) {
        setWeekendResults(res)
      } else {
        setWeekendResults(null)
      }
      setLoadingWeekend(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [latestGp?.season, latestGp?.round])

  return (
    <div className="relative">
      {/* Brief non-blocking loading veil */}
      {loading && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-50 bg-[#f7fafb]/85 backdrop-blur-xs flex items-center justify-center pointer-events-none transition-opacity duration-300"
        >
          <span className="font-display text-2xl font-bold uppercase tracking-[0.12em] text-[#090a0b]">
            LOADING TELEMETRY…
          </span>
        </div>
      )}

      {/* =================================================================== */}
      {/* SECTION 1: NEXT-RACE HERO (Light #f7fafb + ContourBackdrop)         */}
      {/* =================================================================== */}
      <StickySection zIndex={10} className="bg-[#f7fafb] text-[#090a0b]">
        <div className="relative min-h-[calc(100lvh-4rem)] flex flex-col justify-between overflow-hidden">
          <ContourBackdrop tone="light" />

          <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-8 pb-10 flex-1 flex flex-col justify-between gap-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center my-auto">
              {/* Left Rail: Season eyebrow, Oswald 700 display headline, meta rows */}
              <div className="lg:col-span-4 space-y-5">
                <div className="flex items-center gap-2.5">
                  <span className="w-2 h-2 bg-[#02d2e3]" aria-hidden="true" />
                  <span className="font-sans text-xs font-medium uppercase tracking-[0.16em] text-[#090a0b]">
                    SEASON_{nextRace?.season ?? '2026'}
                  </span>
                </div>

                <h1 className="font-display text-5xl sm:text-6xl xl:text-7xl font-bold uppercase leading-[1.02] tracking-[-0.02em] text-[#0b131b]">
                  <ShinyText
                    text={nextRace?.race_name ?? 'FORMULA 1 GRAND PRIX'}
                    color="#0b131b"
                    shineColor="#38bdf8"
                    shineWidth={25}
                    softness={0.88}
                    speed={3.2}
                    delay={1.2}
                    bands={1}
                    glow={0}
                    direction="left"
                    easing="smooth"
                    trigger="loop"
                  />
                </h1>

                <dl className="space-y-2 border-t border-[#dfe5e9] pt-4 text-xs uppercase tracking-[0.1em]">
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[rgb(9_10_11/0.45)]">CIRCUIT</dt>
                    <dd className="font-medium text-[#090a0b] text-right">
                      {nextRace?.circuit_name ?? nextRace?.specs.short_name ?? '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[rgb(9_10_11/0.45)]">COUNTRY</dt>
                    <dd className="font-medium text-[#090a0b] text-right">
                      {nextRace?.country ?? '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[rgb(9_10_11/0.45)]">ROUND</dt>
                    <dd className="font-medium text-[#090a0b] tabular-nums">
                      R{String(nextRace?.round ?? 0).padStart(2, '0')}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[rgb(9_10_11/0.45)]">LOCAL START</dt>
                    <dd className="font-medium text-[#090a0b] tabular-nums">
                      {nextSessLocal.date} · {nextSessLocal.time}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Centerpiece: Interactive 2D->3D Circuit Layout + Live Countdown */}
              <div className="lg:col-span-4 flex flex-col items-center justify-center gap-5 py-4">
                {nextRace && (
                  <HeroCircuit3D
                    svgPath={nextRace.track?.svg_path || nextRace.specs.svg_path}
                    startFinish={nextRace.track?.start_finish ?? nextRace.specs.start_finish}
                    points3d={nextRace.track?.points_3d}
                    outlinePoints={nextRace.specs.outline_points}
                    viewBox={nextRace.track?.viewBox ?? '0 0 1000 1000'}
                    circuitName={nextRace.circuit_name ?? nextRace.specs.short_name}
                  />
                )}

                <RaceCountdown targetIso={targetIso} status={nextRace?.status} />
              </div>

              {/* Right Rail: Two BracketPanel Cards */}
              <div className="lg:col-span-4 space-y-4">
                <BracketPanel variant="transparent" className="p-5 bg-[#ebeef1]/70">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[rgb(9_10_11/0.55)]">
                      <span>NEXT SESSION</span>
                      <span className="font-medium text-[#090a0b] tabular-nums">
                        {nextRace?.next_session?.code ?? 'RACE'}
                      </span>
                    </div>
                    <p className="font-display text-2xl font-bold uppercase tracking-tight text-[#090a0b]">
                      {nextRace?.next_session?.name ?? 'GRAND PRIX'}
                    </p>
                    <p className="text-xs uppercase tracking-[0.1em] text-[rgb(9_10_11/0.65)] tabular-nums">
                      {nextSessLocal.date} · {nextSessLocal.time}
                    </p>
                    <div className="grid grid-cols-3 gap-2 border-t border-[#dfe5e9] pt-3 text-xs">
                      <div>
                        <span className="block text-[10px] uppercase tracking-[0.1em] text-[rgb(9_10_11/0.45)]">
                          LAPS
                        </span>
                        <span className="font-display text-xl font-bold text-[#090a0b] tabular-nums">
                          {nextRace?.specs?.laps ?? '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase tracking-[0.1em] text-[rgb(9_10_11/0.45)]">
                          LENGTH
                        </span>
                        <span className="font-display text-xl font-bold text-[#090a0b] tabular-nums">
                          {nextRace?.specs?.lap_length_km != null
                            ? nextRace.specs.lap_length_km.toFixed(2)
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase tracking-[0.1em] text-[rgb(9_10_11/0.45)]">
                          TURNS
                        </span>
                        <span className="font-display text-xl font-bold text-[#090a0b] tabular-nums">
                          {nextRace?.specs?.corners ?? '—'}
                        </span>
                      </div>
                    </div>

                    {(nextRace?.specs?.race_distance_km != null ||
                      nextRace?.specs?.lap_record ||
                      nextRace?.specs?.qualifying_record) && (
                      <dl className="space-y-1.5 border-t border-[#dfe5e9] pt-3 text-[11px]">
                        {nextRace?.specs?.race_distance_km != null &&
                          Number.isFinite(nextRace.specs.race_distance_km) && (
                            <div className="flex items-center justify-between gap-2">
                              <dt className="uppercase tracking-[0.1em] text-[rgb(9_10_11/0.5)]">
                                RACE DIST
                              </dt>
                              <dd className="font-medium text-[#090a0b] tabular-nums">
                                {nextRace.specs.race_distance_km.toFixed(2)} KM
                              </dd>
                            </div>
                          )}
                        {nextRace?.specs?.lap_record && (
                          <div className="flex items-center justify-between gap-2">
                            <dt className="uppercase tracking-[0.1em] text-[rgb(9_10_11/0.5)] shrink-0">
                              LAP REC
                            </dt>
                            <dd className="font-medium text-[#090a0b] text-right truncate tabular-nums">
                              {nextRace.specs.lap_record}
                            </dd>
                          </div>
                        )}
                        {nextRace?.specs?.qualifying_record && (
                          <div className="flex items-center justify-between gap-2">
                            <dt className="uppercase tracking-[0.1em] text-[rgb(9_10_11/0.5)] shrink-0">
                              POLE REC
                            </dt>
                            <dd className="font-medium text-[#090a0b] text-right truncate tabular-nums">
                              {nextRace.specs.qualifying_record}
                            </dd>
                          </div>
                        )}
                      </dl>
                    )}

                    {nextRace?.sessions && nextRace.sessions.length > 0 && (
                      <div className="border-t border-[#dfe5e9] pt-3 space-y-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[rgb(9_10_11/0.5)]">
                          WEEKEND TIMETABLE (LOCAL)
                        </div>
                        <ul className="space-y-1">
                          {nextRace.sessions.map((sess) => {
                            const local = formatLocalSession(sess.date_start)
                            const isNext =
                              nextRace.next_session?.code === sess.code &&
                              nextRace.next_session?.date_start === sess.date_start
                            return (
                              <li
                                key={`${sess.code}-${sess.date_start}`}
                                className={`flex items-center justify-between gap-2 px-2 py-1 text-[11px] border ${
                                  isNext
                                    ? 'border-[#02d2e3] bg-[#02d2e3]/10 text-[#090a0b] font-semibold'
                                    : 'border-transparent text-[rgb(9_10_11/0.72)]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0 truncate">
                                  <span
                                    className={`w-1.5 h-1.5 shrink-0 ${
                                      isNext ? 'bg-[#02d2e3]' : 'bg-[rgb(9_10_11/0.25)]'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span className="uppercase tracking-[0.06em] truncate">
                                    {sess.name || sess.code}
                                  </span>
                                </span>
                                <span className="tabular-nums shrink-0 text-[10px] uppercase tracking-[0.06em]">
                                  {local.date} · {local.time}
                                </span>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                </BracketPanel>

                <BracketPanel variant="dark" className="p-5">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#b6c1c8]">
                      <span>CHAMPIONSHIP SNAPSHOT</span>
                      <span className="text-[#02d2e3]">R{hub?.rounds_completed ?? '—'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-4 pt-1">
                      <div>
                        <span className="block text-[10px] uppercase tracking-[0.1em] text-[#b6c1c8]">
                          P1 DRIVER
                        </span>
                        <span className="font-display text-2xl font-bold uppercase text-white block mt-0.5 truncate">
                          {p1Driver?.code ?? '—'}
                        </span>
                        <span className="text-[11px] text-[#02d2e3] tabular-nums">
                          {p1Driver ? `${p1Driver.points} PTS` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase tracking-[0.1em] text-[#b6c1c8]">
                          POINTS GAP
                        </span>
                        <span className="font-display text-[38px] font-bold leading-[0.8] tracking-[-0.04em] text-[#02d2e3] tabular-nums block mt-1">
                          +{pointsGap}
                        </span>
                      </div>
                    </div>
                    <div className="border-t border-[#2a2d36] pt-2.5 flex items-center justify-between text-[11px] uppercase tracking-[0.1em]">
                      <span className="text-[#b6c1c8]">CONSTRUCTOR P1</span>
                      <span className="font-medium text-white">
                        {p1Constructor?.team_name ?? '—'}
                      </span>
                    </div>
                  </div>
                </BracketPanel>
              </div>
            </div>

            {/* Bottom Actions Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#dfe5e9] pt-5">
              <div className="flex flex-wrap items-center gap-4">
                <ChamferButton size="lg" onClick={() => onNavigate('telemetry')}>
                  OPEN TELEMETRY
                </ChamferButton>
                <button
                  type="button"
                  onClick={() => onNavigate('championship')}
                  className="text-xs font-medium uppercase tracking-[0.14em] text-[#090a0b] hover:text-[#02d2e3] transition-colors cursor-pointer px-2 py-1"
                >
                  CHAMPIONSHIPS →
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('comms')}
                  className="text-xs font-medium uppercase tracking-[0.14em] text-[#090a0b] hover:text-[#02d2e3] transition-colors cursor-pointer px-2 py-1"
                >
                  RADIO &amp; FLAGS →
                </button>
              </div>
              <span className="text-[11px] uppercase tracking-[0.14em] text-[rgb(9_10_11/0.45)]">
                SCROLL FOR HOT LAP TRACE ↓
              </span>
            </div>
          </div>
        </div>
      </StickySection>

      {/* =================================================================== */}
      {/* SECTION 2: CIRCUIT TELEMETRY & SEASON MAP (Dark #090a0b)            */}
      {/* =================================================================== */}
      <StickySection zIndex={20} className="bg-[#090a0b] text-white">
        <ChequeredDissolve carry="light" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Left Rail */}
            <div className="lg:col-span-5 space-y-5">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 border border-[#2a2d36] bg-[#0e0f14] text-[10px] font-medium uppercase tracking-[0.14em]">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${isDriverClinched ? 'bg-[#D4AF37]' : 'bg-[#02d2e3]'}`}
                  aria-hidden="true"
                />
                <span className={isDriverClinched ? 'text-[#F5D061]' : 'text-[#02d2e3]'}>
                  {isDriverClinched ? 'WORLD CHAMPION · CHAMPIONSHIP CLINCHED' : 'CHAMPIONSHIP LEADER'}
                </span>
              </div>
              <h2 className="font-display text-5xl sm:text-6xl font-bold uppercase leading-[1.02] tracking-tight text-[#02d2e3]">
                <ShinyText
                  text="THE SEASON SO FAR"
                  color="#18d8f0"
                  shineColor="#ffffff"
                  glow={0}
                  shineWidth={30}
                  softness={0.85}
                  speed={3.2}
                  delay={1.2}
                  bands={1}
                  direction="left"
                  easing="smooth"
                  trigger="view"
                />
                <span className="text-white">.</span>
              </h2>
              <div className="w-16 h-[2px] bg-[#02d2e3]" aria-hidden="true" />
              <p className="text-sm text-[#b6c1c8] leading-relaxed max-w-md">
                {p1Driver
                  ? isDriverClinched
                    ? `${p1Driver.name} — ${hub?.season ?? '2026'} WORLD CHAMPION (${p1Driver.team}) clinched the Drivers' title with ${p1Driver.points} points and ${p1Driver.wins} wins${isConstructorClinched && p1Constructor ? `, while ${p1Constructor.team_name} secured the Constructors' Championship` : ''}.`
                    : `${p1Driver.name} (${p1Driver.team}) leads the ${hub?.season ?? '2026'} World Championship with ${p1Driver.points} points and ${p1Driver.wins} victories across ${hub?.rounds_completed ?? '—'} completed rounds.`
                  : 'Live championship standings, mathematical title scenarios, and windowed OpenF1 telemetry across every session.'}
              </p>

              {/* Chamfered 277x78 Standings Plate */}
              <div
                className="relative w-[277px] h-[78px] bg-[#0e0f14] flex items-center justify-between px-4"
                style={{
                  clipPath:
                    'polygon(0 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%)',
                  border: '1px solid #02d2e3',
                }}
              >
                <div className="flex items-center gap-3">
                  <svg
                    viewBox="0 0 32 32"
                    className="w-7 h-7 text-[#02d2e3] animate-spin"
                    style={{ animationDuration: '18s' }}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    aria-hidden="true"
                  >
                    <circle cx="16" cy="16" r="13" />
                    <ellipse cx="16" cy="16" rx="6" ry="13" />
                    <path d="M3 16h26M5 10h22M5 22h22" />
                  </svg>
                  <div className="text-[10px] font-medium uppercase tracking-[0.14em] leading-tight">
                    <span className="block text-white">F1</span>
                    <span className="block text-[#02d2e3]">{hub?.season ?? '2026'}</span>
                  </div>
                </div>
                <div className="text-right text-[10px] uppercase tracking-[0.1em] space-y-0.5 tabular-nums">
                  <div className="text-white font-medium">
                    P1 {p1Driver?.code ?? '—'} · {p1Driver?.points ?? 0}
                  </div>
                  <div className="text-[#b6c1c8]">
                    DONE {hub?.rounds_completed ?? '—'}/{hub?.total_rounds ?? '—'}
                  </div>
                  <div className="text-[#02d2e3]">
                    NEXT R{String(nextRace?.round ?? 0).padStart(2, '0')}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Interactive Circuit Trace Stage */}
            <div className="lg:col-span-7">
              {nextRace && (
                <CircuitTraceStage
                  svgPath={nextRace.track?.svg_path || nextRace.specs.svg_path}
                  outlinePoints={nextRace.specs.outline_points}
                  circuitName={nextRace.circuit_name ?? nextRace.specs.short_name}
                />
              )}
            </div>
          </div>
        </div>
      </StickySection>

      {/* =================================================================== */}
      {/* SECTION 3: CALENDAR STRIP & PADDOCK BRIEF (Light #f7fafb + Dark Band)*/}
      {/* =================================================================== */}
      <section className="relative z-30 bg-[#f7fafb] text-[#090a0b]">
        <ChequeredDissolve carry="dark" />

        <div className="relative overflow-hidden">
          <ContourBackdrop tone="light" />
          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-6 space-y-5">
              <h2 className="font-display text-5xl sm:text-6xl font-bold uppercase leading-[1.02] tracking-tight text-[#090a0b]">
                <ShinyText
                  text="FROM THE PADDOCK"
                  color="#0b131b"
                  shineColor="#06b6d4"
                  glow={0}
                  shineWidth={25}
                  softness={0.88}
                  speed={3.2}
                  delay={1.2}
                  bands={1}
                  direction="left"
                  easing="smooth"
                  trigger="loop"
                />
                <span className="text-[#02d2e3]">.</span>
              </h2>
              {loading && !latestGp ? (
                <Skeleton className="h-12 max-w-lg" />
              ) : (
                <p className="text-sm text-[rgb(9_10_11/0.75)] leading-relaxed max-w-lg">
                  {latestGp
                    ? `Round ${latestGp.round} · ${latestGp.race_name} (${latestGp.circuit_name ?? latestGp.date}): ${latestGp.winner}${latestGp.winner_team ? ` (${latestGp.winner_team})` : ''} claimed victory${latestGp.p2 ? ` ahead of ${latestGp.p2}` : ''}${latestGp.p3 ? ` and ${latestGp.p3}` : ''}.`
                    : p1Driver
                      ? `${p1Driver.name} (${p1Driver.team}) tops the ${hub?.season ?? '2026'} standings with ${p1Driver.points} points across ${hub?.rounds_completed ?? '—'} completed rounds.`
                      : 'Inspect full championship standings, mathematical title scenarios, and head-to-head driver telemetry.'}
                </p>
              )}
              <ChamferButton size="lg" onClick={() => onNavigate('championship')}>
                EXPLORE STANDINGS
              </ChamferButton>
            </div>

            <div className="lg:col-span-6">
              <BracketPanel variant="dark" className="p-6">
                {loading && !latestGp ? (
                  <Skeleton className="h-44" />
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#b6c1c8]">
                      <span>LATEST COMPLETED GP</span>
                      <span className="text-[#02d2e3] tabular-nums">
                        {latestGp
                          ? `R${String(latestGp.round).padStart(2, '0')} · ${latestGp.date}`
                          : `R${String(hub?.rounds_completed ?? 0).padStart(2, '0')}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-3xl font-bold uppercase text-white">
                        {latestGp?.race_name ?? `${hub?.season ?? '2026'} STANDINGS LEADER`}
                      </h3>
                      {latestGp && (
                        <div className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.12em]">
                          <button
                            type="button"
                            onClick={() => setPaddockTab('race')}
                            className={`px-2 py-1 border cursor-pointer transition-colors ${
                              paddockTab === 'race'
                                ? 'border-[#02d2e3] bg-[#02d2e3] text-[#090a0b] font-semibold'
                                : 'border-[#2a2d36] bg-[#1b1d24] text-[#b6c1c8] hover:text-white'
                            }`}
                          >
                            RACE
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaddockTab('qualifying')}
                            className={`px-2 py-1 border cursor-pointer transition-colors ${
                              paddockTab === 'qualifying'
                                ? 'border-[#02d2e3] bg-[#02d2e3] text-[#090a0b] font-semibold'
                                : 'border-[#2a2d36] bg-[#1b1d24] text-[#b6c1c8] hover:text-white'
                            }`}
                          >
                            QUALI
                          </button>
                          {weekendResults?.has_sprint && (
                            <button
                              type="button"
                              onClick={() => setPaddockTab('sprint')}
                              className={`px-2 py-1 border cursor-pointer transition-colors ${
                                paddockTab === 'sprint'
                                  ? 'border-[#02d2e3] bg-[#02d2e3] text-[#090a0b] font-semibold'
                                  : 'border-[#2a2d36] bg-[#1b1d24] text-[#b6c1c8] hover:text-white'
                              }`}
                            >
                              SPRINT
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {paddockTab === 'race' || !latestGp ? (
                      <dl className="divide-y divide-[#2a2d36] border-t border-[#2a2d36] text-xs uppercase tracking-[0.1em]">
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <dt className="text-[#b6c1c8]">P1 WINNER</dt>
                          <dd className="font-medium text-[#02d2e3]">
                            {latestGp?.winner ?? p1Driver?.name ?? '—'}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <dt className="text-[#b6c1c8]">P2</dt>
                          <dd className="font-medium text-white">
                            {latestGp?.p2 ?? p2Driver?.name ?? '—'}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <dt className="text-[#b6c1c8]">P3</dt>
                          <dd className="font-medium text-white">
                            {latestGp?.p3 ?? hub?.drivers?.[2]?.name ?? '—'}
                          </dd>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <dt className="text-[#b6c1c8]">FASTEST LAP</dt>
                          <dd className="font-medium text-white tabular-nums">
                            {latestGp?.fastest_lap ?? (p1Driver ? `${p1Driver.points} PTS` : '—')}
                          </dd>
                        </div>
                      </dl>
                    ) : loadingWeekend ? (
                      <Skeleton className="h-36" />
                    ) : paddockTab === 'qualifying' ? (
                      (weekendResults?.qualifying?.length ?? 0) === 0 ? (
                        <p className="text-xs text-[#b6c1c8] border-t border-[#2a2d36] pt-3">
                          Qualifying times unavailable for this round.
                        </p>
                      ) : (
                        <div className="border-t border-[#2a2d36] pt-2 max-h-48 overflow-y-auto" data-lenis-prevent>
                          <table className="w-full text-left text-[11px] tabular-nums">
                            <thead className="text-[10px] uppercase tracking-[0.12em] text-[#b6c1c8]">
                              <tr>
                                <th className="py-1 pr-2">P</th>
                                <th className="py-1 pr-2">DRIVER</th>
                                <th className="py-1 px-1.5 text-right">Q1</th>
                                <th className="py-1 px-1.5 text-right">Q2</th>
                                <th className="py-1 pl-1.5 text-right text-[#02d2e3]">Q3</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#2a2d36]/60">
                              {weekendResults!.qualifying.slice(0, 10).map((row, idx) => (
                                <tr key={`q-${row.code}-${row.position ?? idx}`}>
                                  <td className="py-1.5 pr-2 font-semibold text-white">
                                    {row.position ?? idx + 1}
                                  </td>
                                  <td className="py-1.5 pr-2 font-medium text-white">
                                    {row.code}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right text-[#b6c1c8]">
                                    {row.q1 ?? '—'}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right text-[#b6c1c8]">
                                    {row.q2 ?? '—'}
                                  </td>
                                  <td className="py-1.5 pl-1.5 text-right text-[#02d2e3] font-medium">
                                    {row.q3 ?? '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )
                    ) : (weekendResults?.sprint?.length ?? 0) === 0 ? (
                      <p className="text-xs text-[#b6c1c8] border-t border-[#2a2d36] pt-3">
                        No Sprint session for this Grand Prix weekend.
                      </p>
                    ) : (
                      <div className="border-t border-[#2a2d36] pt-2 max-h-48 overflow-y-auto" data-lenis-prevent>
                        <table className="w-full text-left text-[11px] tabular-nums">
                          <thead className="text-[10px] uppercase tracking-[0.12em] text-[#b6c1c8]">
                            <tr>
                              <th className="py-1 pr-2">P</th>
                              <th className="py-1 pr-2">DRIVER</th>
                              <th className="py-1 px-1.5 text-right">TIME / STATUS</th>
                              <th className="py-1 pl-1.5 text-right text-[#02d2e3]">PTS</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2a2d36]/60">
                            {weekendResults!.sprint.slice(0, 8).map((row, idx) => (
                              <tr key={`sp-${row.code}-${row.position ?? idx}`}>
                                <td className="py-1.5 pr-2 font-semibold text-white">
                                  {row.position ?? idx + 1}
                                </td>
                                <td className="py-1.5 pr-2 font-medium text-white">
                                  {row.code}
                                </td>
                                <td className="py-1.5 px-1.5 text-right text-[#b6c1c8]">
                                  {row.time ?? row.status ?? '—'}
                                </td>
                                <td className="py-1.5 pl-1.5 text-right text-[#02d2e3] font-medium">
                                  {row.points}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </BracketPanel>
            </div>
          </div>
        </div>

        {/* Bottom Dark Band: 5-Round Horizontal Calendar Strip */}
        {strip.length > 0 && (
          <div className="bg-[#090a0b] text-white border-t border-[#2a2d36] py-10 px-4 sm:px-6">
            <div className="max-w-7xl mx-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-stretch">
                {strip.map((item) => {
                  const isActive = item.status === 'LIVE' || item.status === 'NEXT'
                  const inner = (
                    <div className="p-4 h-full flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em]">
                        <span className="text-[#b6c1c8] tabular-nums">
                          R{String(item.round).padStart(2, '0')}
                        </span>
                        {isActive ? (
                          <span className="inline-flex items-center gap-1.5 text-[#02d2e3] font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#02d2e3] animate-pulse" />
                            {item.status}
                          </span>
                        ) : (
                          <span className="text-[rgb(255_255_255/0.4)] tabular-nums">
                            {item.date}
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="font-display text-xl font-bold uppercase text-white leading-tight">
                          {item.short_name}
                        </p>
                        <p className="text-[11px] uppercase tracking-[0.08em] text-[#b6c1c8] truncate mt-0.5">
                          {item.race_name}
                        </p>
                      </div>
                      <div className="border-t border-[#2a2d36] pt-2 text-[10px] uppercase tracking-[0.12em]">
                        {item.winner ? (
                          <span className="text-[#02d2e3]">WIN · {item.winner}</span>
                        ) : (
                          <span className="text-[rgb(255_255_255/0.45)]">{item.country}</span>
                        )}
                      </div>
                    </div>
                  )

                  return isActive ? (
                    <BracketPanel key={item.round} variant="dark" className="bg-[#1b1d24]">
                      {inner}
                    </BracketPanel>
                  ) : (
                    <div
                      key={item.round}
                      className="border border-[#2a2d36] bg-[#0e0f14]"
                    >
                      {inner}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* =================================================================== */}
      {/* SECTION 4: EDITORIAL SIGN-OFF FOOTER                                */}
      {/* =================================================================== */}
      <EditorialFooter onNavigate={onNavigate} />
    </div>
  )
}
